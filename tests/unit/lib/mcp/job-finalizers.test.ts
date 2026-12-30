// @vitest-environment node
/**
 * The two polling tools of the user MCP go through one job-finalizer registry:
 * the job's type picks its finalizer, each tool finishes only its own jobs
 * and points at the other for the rest, and the billed lifecycle closes a job
 * (and counts its funnel event) once however often it is polled.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../convex/_generated/api', async () =>
  (await import('../../../helpers/mcp-tool-harness')).namedRefsApiModule(),
);

const internalCalls = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn() }));
vi.mock('@/lib/oauth/server', () => ({
  callInternalAction: vi.fn(),
  callInternalQuery: (ref: string, args: unknown) => internalCalls.query(ref, args),
  callInternalMutation: (ref: string, args: unknown) => internalCalls.mutation(ref, args),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/pdf/renderer', () => ({ renderPdfToBuffer: vi.fn() }));

import { USER_JOB_FINALIZERS, registerUserFeatureTools } from '@/lib/mcp/user/tools';
import * as harness from '../../../helpers/mcp-tool-harness';

type Handler = (input: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }>;

const client = { query: vi.fn(), mutation: vi.fn(), action: vi.fn() };
const tools = () =>
  harness.collectTools<Handler>((server) => registerUserFeatureTools(server, harness.fakePrincipal(client)));
const poll = (tool: 'get_ai_job_result' | 'get_job_search_ai_result') => tools().get(tool)!({ jobId: 'job_1' });
const text = (result: { content: { text: string }[] }) => result.content[0]!.text;

function storedJob(type: string, context: unknown, fields: Record<string, unknown> = {}) {
  internalCalls.query.mockResolvedValue({
    type,
    status: 'completed',
    mcpContext: typeof context === 'string' ? context : JSON.stringify(context),
    ...fields,
  });
}

const roastContext = { version: 1, feature: 'cvRoast', cvContent: 'cv', brutalityLevel: 'brutal' };

beforeEach(() => {
  internalCalls.query.mockReset();
  internalCalls.mutation.mockReset();
  client.query.mockReset();
  client.mutation.mockReset().mockResolvedValue(undefined);
});

describe('job-finalizer registry', () => {
  it('looks the job up for the token user only', async () => {
    internalCalls.query.mockResolvedValue(null);
    const result = await poll('get_ai_job_result');
    expect(text(result)).toBe('AI job not found.');
    expect(internalCalls.query).toHaveBeenCalledWith('aiJobs:getMcpJob', { jobId: 'job_1', userId: 'user_123' });
  });

  it('points each polling tool at the other for jobs it does not finish', async () => {
    storedJob('cvRoast', roastContext);
    expect(text(await poll('get_job_search_ai_result'))).toMatch(/use get_ai_job_result/);
    storedJob('extractJob', { version: 1, feature: 'extractJob' });
    expect(text(await poll('get_ai_job_result'))).toMatch(/use get_job_search_ai_result/);
  });

  it('refuses a stored context that does not match the job type, without throwing', async () => {
    storedJob('cvRoast', '{not json');
    const corrupt = await poll('get_ai_job_result');
    expect(corrupt).toMatchObject({ isError: true });
    expect(text(corrupt)).toBe('AI job context does not match its feature.');
    storedJob('cvRoast', { version: 1, feature: 'resumeBuilder', roastId: 'r', locale: 'es' });
    expect(text(await poll('get_ai_job_result'))).toBe('AI job context does not match its feature.');
  });

  it('answers a running job with the poll hint', async () => {
    storedJob('selfMapping', { version: 1, feature: 'selfMapping' }, { status: 'processing' });
    expect(JSON.parse(text(await poll('get_ai_job_result')))).toEqual({
      jobId: 'job_1',
      status: 'processing',
      pollAfterSeconds: 5,
    });
  });

  it('closes a failed billed job once and counts the error once', async () => {
    storedJob('cvRoast', roastContext, { status: 'failed', error: 'model down' });
    internalCalls.mutation.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    expect(text(await poll('get_ai_job_result'))).toBe('AI job failed: model down');
    expect(text(await poll('get_ai_job_result'))).toBe('AI job failed: model down');
    expect(internalCalls.mutation).toHaveBeenCalledTimes(2);
    const tracked = client.mutation.mock.calls.filter(([ref]) => ref === 'featureEvents:track');
    expect(tracked).toEqual([['featureEvents:track', { feature: 'cvRoast', event: 'error', source: 'mcp' }]]);
  });

  it('finishes a completed roast with the id completeJob saved', async () => {
    storedJob('cvRoast', roastContext, { result: { score: 70, extra: null }, modelUsed: 'm', resultId: 'roast_1' });
    internalCalls.mutation.mockResolvedValue(true);
    expect(JSON.parse(text(await poll('get_ai_job_result')))).toEqual({
      jobId: 'job_1',
      status: 'completed',
      id: 'roast_1',
      analysis: { score: 70 },
    });
    expect(internalCalls.mutation).toHaveBeenCalledWith('aiJobs:finalizeMcpJob', {
      jobId: 'job_1',
      userId: 'user_123',
      resultId: 'roast_1',
    });
  });

  it('declares a funnel feature for every quota-bearing job and lists their starters', () => {
    for (const type of ['cvRoast', 'resumeBuilder', 'resumeExtract', 'resumeAssist', 'resumeQuestions']) {
      expect(USER_JOB_FINALIZERS.featureOf(type), type).toBeDefined();
    }
    expect(USER_JOB_FINALIZERS.featureOf('extractJob')).toBeUndefined();
    expect(USER_JOB_FINALIZERS.startersFor('get_job_search_ai_result')).toEqual([
      'start_onboarding_interview',
      'extract_job_posting',
      'generate_onboarding_profile',
    ]);
  });
});

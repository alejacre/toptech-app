/**
 * Mi CV extras and the mock interview detail over the user MCP
 * (src/lib/mcp/user/resume-extra-tools.ts): the "questions, then rewrite"
 * flow goes through aiJobs.create with the same job types, inputs and prepaid
 * link as /api/resume/questions and /api/resume/assist; materials and
 * document settings call the same Convex functions as the page. The Convex
 * client is mocked; assertions are on which refs run with what args.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../convex/_generated/api', async () =>
  (await import('../../../helpers/mcp-tool-harness')).namedRefsApiModule(),
);

const oauthMocks = vi.hoisted(() => ({ query: vi.fn(), mutation: vi.fn() }));
vi.mock('@/lib/oauth/server', () => ({
  callInternalAction: vi.fn(),
  callInternalQuery: (ref: string, args: unknown) => oauthMocks.query(ref, args),
  callInternalMutation: (ref: string, args: unknown) => oauthMocks.mutation(ref, args),
}));

const fakeClient = { query: vi.fn(), mutation: vi.fn(), action: vi.fn() };
vi.mock('@/lib/mcp/user/convex-client', () => ({ getConvexUserClient: () => fakeClient }));
vi.mock('@/lib/mcp/request-context', () => ({ getRequestContext: () => ({ role: 'user', userId: 'user_123' }) }));
vi.mock('server-only', () => ({}));

import { registerUserFeatureTools } from '@/lib/mcp/user/tools';
import * as harness from '../../../helpers/mcp-tool-harness';

type ToolResult = { content: Array<{ text?: string }>; isError?: boolean };
type Handler = (input: Record<string, unknown>) => Promise<ToolResult>;

const collectTools = () => harness.collectTools<Handler>(registerUserFeatureTools);
const mutationArgs = (ref: string) => harness.mutationArgs(fakeClient, ref);
const parse = (r: ToolResult) => JSON.parse(r.content[0].text as string);

const doc = {
  _id: 'doc_1',
  userId: 'user_123',
  title: 'Mi CV',
  locale: 'es',
  header: { name: 'Test Person' },
  summary: 'Analyst.',
  experiences: [{ company: 'Acme', role: 'Analyst', bullets: ['Built reports'] }],
  education: [],
  skills: ['SQL'],
  languages: [],
  certifications: [],
  customSections: [],
};

let queries: Record<string, unknown>;

beforeEach(() => {
  fakeClient.query.mockReset();
  fakeClient.mutation.mockReset();
  oauthMocks.query.mockReset();
  oauthMocks.mutation.mockReset();
  oauthMocks.mutation.mockResolvedValue(true);
  process.env.CONVEX_DEPLOY_KEY = 'deploy-key';
  queries = {
    'resumeDocuments:getById': doc,
    'billing:getMyEntitlements': { modelTier: 'haiku' },
    'resumeMaterials:textsForAssist': [{ title: 'Old CV', text: 'Built reports in SQL for finance.' }],
    'aiJobs:getStatus': { type: 'resumeQuestions', result: { questions: [{ question: 'How many reports?' }] } },
  };
  fakeClient.query.mockImplementation(async (ref: string) => (ref in queries ? queries[ref] : null));
  fakeClient.mutation.mockImplementation(async (ref: string) => {
    if (ref === 'aiJobs:create') return 'job_async_1';
    if (ref === 'resumeMaterials:add') return 'mat_1';
    return null;
  });
});

describe('resume questions, then rewrite', () => {
  it('ask_resume_questions enqueues the questions job with the material, like the web route', async () => {
    const result = await collectTools().get('ask_resume_questions')!({
      documentId: 'doc_1',
      target: 'experiences.0.bullets.0',
      locale: 'es',
    });

    expect(result.isError).not.toBe(true);
    const job = mutationArgs('aiJobs:create') as {
      type: string;
      userMessage: string;
      resumeContext: unknown;
      mcpContext: string;
    };
    expect(job.type).toBe('resumeQuestions');
    expect(job.userMessage).toContain('Built reports in SQL for finance');
    expect(job.resumeContext).toMatchObject({ documentId: 'doc_1', target: 'experiences.0.bullets.0' });
    expect(JSON.parse(job.mcpContext)).toMatchObject({ feature: 'resumeQuestions', documentId: 'doc_1' });
    expect(parse(result)).toMatchObject({ jobId: 'job_async_1', nextTool: 'get_ai_job_result' });
  });

  it('refuses a document that is not the caller own before any job', async () => {
    queries['resumeDocuments:getById'] = null;

    const result = await collectTools().get('ask_resume_questions')!({
      documentId: 'doc_x',
      target: 'summary',
      locale: 'es',
    });

    expect(result.isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });

  it('get_ai_job_result returns the questions and points to answer_resume_questions', async () => {
    oauthMocks.query.mockResolvedValue({
      status: 'completed',
      type: 'resumeQuestions',
      modelUsed: 'gpt-6-luna',
      result: { questions: [{ question: 'How many reports?', why: 'scale', suggestion: '', source: '' }] },
      mcpContext: JSON.stringify({ version: 1, feature: 'resumeQuestions', documentId: 'doc_1', target: 'summary' }),
    });

    const result = await collectTools().get('get_ai_job_result')!({ jobId: 'qjob_1' });

    expect(result.isError).not.toBe(true);
    expect(parse(result)).toMatchObject({
      status: 'completed',
      questionsJobId: 'qjob_1',
      documentId: 'doc_1',
      target: 'summary',
      questions: [{ question: 'How many reports?' }],
      nextTool: 'answer_resume_questions',
    });
    expect(oauthMocks.mutation).toHaveBeenCalledWith(
      'aiJobs:finalizeMcpJob',
      expect.objectContaining({ jobId: 'qjob_1', resultId: 'doc_1' }),
    );
  });

  it('answer_resume_questions enqueues the prepaid rewrite with only the asked answers', async () => {
    const result = await collectTools().get('answer_resume_questions')!({
      documentId: 'doc_1',
      target: 'summary',
      questionsJobId: 'qjob_1',
      answers: [
        { question: 'How many reports?', answer: 'Twelve a month' },
        { question: 'Not asked', answer: 'Ignored' },
      ],
      kind: 'improve',
      locale: 'es',
    });

    expect(result.isError).not.toBe(true);
    const job = mutationArgs('aiJobs:create') as { type: string; userMessage: string; resumeContext: unknown };
    expect(job.type).toBe('resumeAssist');
    expect(job.resumeContext).toMatchObject({ documentId: 'doc_1', target: 'summary', prepaidByJobId: 'qjob_1' });
    expect(job.userMessage).toContain('Twelve a month');
    expect(job.userMessage).not.toContain('Ignored');
  });

  it('answer_resume_questions refuses a job that is not a questions job', async () => {
    queries['aiJobs:getStatus'] = { type: 'cvRoast', result: {} };

    const result = await collectTools().get('answer_resume_questions')!({
      documentId: 'doc_1',
      target: 'summary',
      questionsJobId: 'job_9',
      answers: [],
      kind: 'improve',
      locale: 'es',
    });

    expect(result.isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });
});

describe('resume materials and document settings', () => {
  it('lists, adds and deletes materials through resumeMaterials', async () => {
    queries['resumeMaterials:listMine'] = [{ id: 'mat_1', title: 'Old CV', format: 'note', chars: 30 }];
    const tools = collectTools();

    expect(parse(await tools.get('list_my_resume_materials')!({}))).toEqual([
      { id: 'mat_1', title: 'Old CV', format: 'note', chars: 30 },
    ]);

    const added = await tools.get('add_resume_material')!({ title: 'Project', format: 'md', text: 'Notes.' });
    expect(parse(added)).toEqual({ id: 'mat_1' });
    expect(mutationArgs('resumeMaterials:add')).toEqual({ title: 'Project', format: 'md', text: 'Notes.' });

    const removed = await tools.get('delete_resume_material')!({ id: 'mat_1' });
    expect(removed.isError).not.toBe(true);
    expect(mutationArgs('resumeMaterials:remove')).toEqual({ id: 'mat_1' });
    // Destructive: audited before it runs.
    expect(oauthMocks.mutation).toHaveBeenCalledWith(
      'mcpAudit:record',
      expect.objectContaining({ tool: 'delete_resume_material' }),
    );
  });

  it('update_resume_document_settings sends only the settings given', async () => {
    const result = await collectTools().get('update_resume_document_settings')!({
      id: 'doc_1',
      template: 'modern',
      careerLevel: 'switcher',
    });

    expect(result.isError).not.toBe(true);
    expect(mutationArgs('resumeDocuments:updateSettings')).toEqual({
      id: 'doc_1',
      template: 'modern',
      careerLevel: 'switcher',
    });
  });

  it('update_resume_document_settings refuses a call that changes nothing', async () => {
    const result = await collectTools().get('update_resume_document_settings')!({ id: 'doc_1' });

    expect(result.isError).toBe(true);
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });
});

describe('get_mock_interview', () => {
  it('returns one of my interviews with its feedback, without internal ids', async () => {
    queries['mockInterviews:getById'] = {
      _id: 'mi_1',
      _creationTime: 1,
      userId: 'user_123',
      email: 'someone@example.com',
      audioStorageId: 'storage_1',
      aiJobId: 'job_1',
      company: 'Acme',
      question: 'Data Engineer',
      format: 'voice',
      analysis: { overallScore: 70 },
      transcript: [{ role: 'user', text: 'Hello' }],
      createdAt: 1,
    };

    const result = await collectTools().get('get_mock_interview')!({ id: 'mi_1' });

    expect(result.isError).not.toBe(true);
    const interview = parse(result);
    expect(interview).toMatchObject({ id: 'mi_1', company: 'Acme', analysis: { overallScore: 70 } });
    expect(interview).not.toHaveProperty('email');
    expect(interview).not.toHaveProperty('userId');
    expect(interview).not.toHaveProperty('audioStorageId');
    expect(fakeClient.mutation).not.toHaveBeenCalled();
  });

  it('reads another user interview as not found', async () => {
    const result = await collectTools().get('get_mock_interview')!({ id: 'mi_x' });
    expect(result.isError).toBe(true);
  });
});

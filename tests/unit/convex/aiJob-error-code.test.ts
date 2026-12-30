// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const providerReplies: Array<() => unknown> = [];

vi.mock('../../../convex/lib/providers/openai', () => ({
  callOpenAI: vi.fn(async () => {
    const next = providerReplies.shift();
    if (!next) throw new Error('no scripted reply');
    return next();
  }),
}));

import { internal } from '../../../convex/_generated/api';
import { AI_JOB_ERRORS } from '../../../src/lib/constants/ai-job-errors';
import { makeConvexTest } from '../_convex-test-setup';

/**
 * What a failed job stores: `error` reaches the browser (aiJobs.getStatus), so
 * it is always a stable code; the provider's own text, which can echo request
 * bodies, stays in the admin-only `errorDetail`.
 */
async function runFailingJob(): Promise<{ error?: string; errorDetail?: string; status?: string }> {
  const t = makeConvexTest();
  const jobId = await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { email: 'candidate@example.com', createdAt: Date.now() } as never);
    return ctx.db.insert('aiJobs', {
      userId,
      type: 'extractJob',
      status: 'pending',
      systemPrompt: 'system',
      userMessage: JSON.stringify([{ type: 'text', text: 'posting' }]),
      toolDefinition: JSON.stringify({ name: 'submit', description: '', input_schema: { type: 'object' } }),
      toolChoiceType: 'tool',
      toolChoiceName: 'submit',
      model: 'gpt-6-luna',
      maxTokens: 100,
      temperature: 0,
      createdAt: Date.now(),
    } as never);
  });
  await t.action(internal.aiJob.processJob, { jobId });
  const job = await t.run(async (ctx) => ctx.db.get(jobId));
  return { error: job?.error, errorDetail: job?.errorDetail, status: job?.status };
}

const truncated = () => ({ toolInput: null, truncated: true, usage: { inputTokens: 1, outputTokens: 1 } });

describe('processJob failure codes', () => {
  beforeEach(() => {
    providerReplies.length = 0;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('never lets a provider message reach the client-visible error field', async () => {
    const providerMessage = '400 {"error":{"message":"Invalid request: messages[0].content ... prompt"}}';
    providerReplies.push(() => {
      throw new Error(providerMessage);
    });

    expect(await runFailingJob()).toEqual({
      status: 'failed',
      error: AI_JOB_ERRORS.providerFailure,
      errorDetail: providerMessage,
    });
  });

  it('stores a pipeline code as itself, with no detail', async () => {
    // Truncated twice: the doubled ceiling was not enough either.
    providerReplies.push(truncated, truncated);

    expect(await runFailingJob()).toEqual({ status: 'failed', error: AI_JOB_ERRORS.cvTooLong, errorDetail: undefined });
  });

  it('stores the kill switch as its own code and sends nothing', async () => {
    vi.stubEnv('AI_DISABLED', 'true');
    providerReplies.push(truncated);

    expect(await runFailingJob()).toEqual({
      status: 'failed',
      error: AI_JOB_ERRORS.aiDisabled,
      errorDetail: undefined,
    });
    expect(providerReplies).toHaveLength(1);
  });
});

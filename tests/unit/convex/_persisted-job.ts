import { internal } from '../../../convex/_generated/api';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import type { AiJobPersistContext } from '../../../convex/lib/aiJobPersistContext';
import type { makeConvexTest } from '../_convex-test-setup';

/**
 * Persist a feature row the way production does: a processing job carrying the
 * route's persistContext, completed by `completeJob` with the model's result.
 */
export async function completePersistedJob(
  t: ReturnType<typeof makeConvexTest>,
  userId: Id<'users'>,
  persistContext: AiJobPersistContext,
  result: Record<string, unknown>,
  extra: Partial<Doc<'aiJobs'>> = {},
): Promise<{ jobId: Id<'aiJobs'>; resultId: string | undefined }> {
  const jobId = await t.run((ctx) =>
    ctx.db.insert('aiJobs', {
      userId,
      type: persistContext.feature,
      status: 'processing',
      systemPrompt: 'system',
      userMessage: '[]',
      toolDefinition: '{}',
      toolChoiceType: 'tool',
      model: 'gpt-5-mini',
      maxTokens: 100,
      temperature: 0,
      persistContext,
      createdAt: Date.now(),
      ...extra,
    }),
  );
  await t.mutation(internal.aiJobs.completeJob, { jobId, result, modelUsed: 'gpt-5-mini' });
  const job = await t.run((ctx) => ctx.db.get(jobId));
  return { jobId, resultId: job?.resultId };
}

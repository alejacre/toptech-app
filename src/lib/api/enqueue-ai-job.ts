import type { ConvexHttpClient } from 'convex/browser';
import type { AiJobParams } from '@/lib/ai/features/job-params';
import type { AiJobType } from '@/lib/constants/ai-job-types';
import { modelForTier, type ModelTier } from '@/lib/constants/ai-models';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import type { AiJobPersistContext } from '../../../convex/lib/aiJobPersistContext';

/** What a feature hands the queue: the serialized call and the request facts its saved row needs. */
export interface PreparedAiJob {
  params: AiJobParams;
  /** Set when `completeJob` inserts the feature row itself, so no client saves results. */
  persistContext?: AiJobPersistContext;
}

/**
 * Delete the images a refused job will never read. The route uploaded them
 * before `aiJobs.create` ran and the refusal rolled back everything it wrote,
 * so no row names them for retention. A failed cleanup is logged and the
 * caller still gets the refusal, which is what the user has to see; the blobs
 * then show in `cleanup.purgeUnreferencedUploads`' report, which deletes them
 * only once non-audio purging is enabled.
 */
async function discardUnusedImages(
  convex: Pick<ConvexHttpClient, 'mutation'>,
  storageIds: Id<'_storage'>[],
): Promise<void> {
  try {
    await convex.mutation(api.aiJobs.discardUnusedImages, {
      bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET,
      storageIds,
    });
  } catch (cleanupError) {
    console.error('[enqueueAiJob] could not delete the uploaded images of a refused job:', cleanupError);
  }
}

/**
 * Queue one AI job as the caller (their Convex client, so the job is theirs and
 * blocked accounts are refused). The only place that names the Next-to-Convex
 * bridge secret `aiJobs.create` requires and turns a tier into a model; the
 * user MCP passes `mcpContext` so its result tool can finish the job. When the
 * job is refused, the images uploaded for it are deleted before the refusal
 * is rethrown.
 */
export async function enqueueAiJob(
  convex: Pick<ConvexHttpClient, 'mutation'>,
  job: PreparedAiJob & { type: AiJobType; tier: ModelTier; mcpContext?: string },
): Promise<Id<'aiJobs'>> {
  try {
    return await convex.mutation(api.aiJobs.create, {
      bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET,
      type: job.type,
      ...job.params,
      model: modelForTier(job.tier),
      ...(job.persistContext && { persistContext: job.persistContext }),
      ...(job.mcpContext && { mcpContext: job.mcpContext }),
    });
  } catch (error) {
    const storageIds = job.params.imageStorageIds ?? [];
    if (storageIds.length > 0) await discardUnusedImages(convex, storageIds);
    throw error;
  }
}

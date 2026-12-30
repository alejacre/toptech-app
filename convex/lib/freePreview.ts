import type { Doc } from '../_generated/dataModel';
import { isFreeTrialFor } from './billingHelpers';
import { isFreePreviewJobType, withFreePreview, type FreePreview } from '../../src/lib/billing/free-preview';

/**
 * The Free plan's partial result, decided and cut in one place. Whether a job
 * runs as a preview is decided once, when it is created (`aiJobs.create`
 * stamps `freePreview`); the cut runs once, when it completes, before the job
 * result or the feature row is written, so the locked part is never stored.
 * A synchronous user-MCP run decides and cuts the same way when its result is
 * saved (`persistSyncResult`).
 */

/** Whether the account gets the partial result of this job type. */
export function runsAsFreePreview(type: string, account: Parameters<typeof isFreeTrialFor>[1]): boolean {
  return isFreePreviewJobType(type) && isFreeTrialFor(type, account);
}

/** The result `completeJob` stores: cut to the preview when the job was created as one. */
export function applyFreePreviewToJobResult(job: Pick<Doc<'aiJobs'>, 'type' | 'freePreview'>, result: unknown) {
  return job.freePreview ? withFreePreview(job.type, result) : result;
}

/** The `freePreview` a preview job's feature row stores (the result was already cut). */
export function freePreviewRowFields(
  job: Pick<Doc<'aiJobs'>, 'freePreview'>,
  result: Record<string, unknown>,
): { freePreview?: FreePreview } {
  const preview = job.freePreview ? (result.freePreview as FreePreview | undefined) : undefined;
  if (!preview) return {};
  return {
    freePreview: {
      lockedCount: preview.lockedCount,
      ...(preview.lockedQuickWins && { lockedQuickWins: preview.lockedQuickWins }),
      ...(preview.lockedSections && { lockedSections: preview.lockedSections }),
    },
  };
}

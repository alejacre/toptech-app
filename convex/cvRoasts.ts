import { mutation, query, type MutationCtx } from './_generated/server';
import { v, ConvexError } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { getAuthUserId } from './auth';
import { getFeatureByIdForCurrentUser } from './lib/featureHelpers';
import { requireAuthenticatedUser } from './lib/authHelpers';
import { CV_SOURCE_RULE, requireFreshUpload } from './lib/uploadGuards';
import { consumeUserWindow } from './lib/userWindowCounter';
import { afterFeatureRowInserted } from './lib/featureRows';

/**
 * Upload URLs per user per 24 h. One URL serves a CV page image, a CV source
 * file, a resume extract image or one LinkedIn screenshot, so a heavy day of
 * real use stays far below this; the cap stops farming for unbounded storage.
 */
const CV_UPLOAD_URLS_PER_DAY = 100;

export const getMyRecent = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const items = await ctx.db
      .query('cvRoasts')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .take(5);

    return items.map((r) => ({
      id: r._id,
      brutalityLevel: r.brutalityLevel,
      verdict: r.analysis.sixSecondVerdict.slice(0, 100),
      title: r.title,
      createdAt: r.createdAt,
    }));
  },
});

export const getById = query({
  args: { id: v.id('cvRoasts') },
  handler: async (ctx, { id }) => getFeatureByIdForCurrentUser(ctx, id),
});

/**
 * The original CV behind a roast that was analyzed from its page image (a
 * scanned PDF stores no text, see /api/roast-cv). Resume Builder renders it
 * again in the browser to extract from the image. Null for roasts with text,
 * without a stored file, or owned by someone else.
 */
export const getScannedSourceFile = query({
  args: { id: v.id('cvRoasts') },
  handler: async (ctx, { id }) => {
    const roast = await getFeatureByIdForCurrentUser(ctx, id);
    if (!roast?.cvFileId || roast.cvContent.trim() !== '') return null;
    const [file, url] = await Promise.all([ctx.db.system.get(roast.cvFileId), ctx.storage.getUrl(roast.cvFileId)]);
    if (!file || !url) return null;
    return { url, contentType: file.contentType ?? 'application/pdf' };
  },
});

/**
 * Signed upload URL for the CV and image uploads of the career tools (the CV
 * Roast source file, and the page images and screenshots the API routes
 * store). Unattached blobs are deleted by `cleanup.purgeUnreferencedUploads`.
 */
export const generateUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireAuthenticatedUser(ctx);
    const allowed = await consumeUserWindow(ctx, {
      key: userId.toString(),
      endpoint: 'upload:cvRoast',
      amount: 1,
      limit: CV_UPLOAD_URLS_PER_DAY,
      windowMs: 24 * 60 * 60 * 1000,
    });
    if (!allowed) throw new ConvexError('Upload limit reached');
    return await ctx.storage.generateUploadUrl();
  },
});

type CvRoastFields = Omit<Doc<'cvRoasts'>, '_id' | '_creationTime' | 'userId' | 'createdAt'>;

/**
 * Insert one roast and run its side effects. Only `completeJob` inserts
 * roasts, relying on the checks `aiJobs.create` ran for the job (quota,
 * ownership) and on the aiJob output gate the result already passed.
 */
export async function insertCvRoast(
  ctx: MutationCtx,
  userId: Id<'users'>,
  fields: CvRoastFields,
): Promise<Id<'cvRoasts'>> {
  const roastId = await ctx.db.insert('cvRoasts', { userId, ...fields, createdAt: Date.now() });
  await afterFeatureRowInserted(ctx, 'cvRoasts', userId);
  return roastId;
}

/**
 * Attach the uploaded original CV to a roast that `completeJob` persisted. The
 * browser uploads the file only after the analysis succeeds, so it is linked
 * afterwards; the analysis itself is never taken from the browser.
 */
export const attachSourceFile = mutation({
  args: { id: v.id('cvRoasts'), cvFileId: v.id('_storage') },
  handler: async (ctx, { id, cvFileId }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const roast = await ctx.db.get(id);
    if (!roast || roast.userId !== userId) throw new Error('CV analysis not found');
    if (roast.cvFileId) return;
    // Only the caller's own fresh .pdf/.docx upload: an existing
    // blob such as a resource file could otherwise be adopted and downloaded.
    await requireFreshUpload(ctx, cvFileId, CV_SOURCE_RULE);
    await ctx.db.patch(id, { cvFileId });
  },
});

import { query } from './_generated/server';
import { v } from 'convex/values';
import { getAuthUserId } from './auth';

/**
 * Laura's check-ins ended with coaching on 24/11/2026. This stub keeps tabs
 * opened on the previous frontend working until they reload: no notice
 * (null, as when there was none). The `lauraCheckIns` table stays for the
 * account export and deletion.
 * TODO(#304, remove after 2026-12-31): delete this module once that release is gone.
 */
export const getMine = query({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    // The old query's own gate; there are no check-ins any more, signed in or not.
    await getAuthUserId(ctx);
    return null;
  },
});

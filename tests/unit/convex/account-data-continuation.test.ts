// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';

async function seed(t: ReturnType<typeof makeConvexTest>, deleting = false) {
  return t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', {
      email: 'continuation@example.test',
      ...(deleting ? { deletionRequestedAt: Date.now() } : {}),
    });
    const errorId = await ctx.db.insert('errorLogs', {
      userId,
      feature: 'cvRoast',
      errorType: 'parse_error',
      errorMessage: 'Synthetic retained report',
      browserInfo: { userAgent: 'test', platform: 'test', language: 'es', viewportWidth: 1, viewportHeight: 1 },
      pageUrl: '/',
      timestamp: Date.now(),
      phase: 'pdf_parse',
      status: 'new',
    });
    return { userId, errorId };
  });
}

// Index 63 identifies errorLogs in the already-persisted 2026-10-24 cursor
// protocol. It must not change when preceding empty tables are retired.
const OLD_ERROR_POSITION = { tableIndex: 63, sourceIndex: 0, keyIndex: 0, cursor: null };

describe('account data continuation across a schema release', () => {
  it('finishes a deletion already paused on the original user-row ordinal', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) =>
      ctx.db.insert('users', { email: 'last-step@example.test', deletionRequestedAt: Date.now() }),
    );
    await t.mutation(internal.accountData.eraseStep, {
      subject: { userId, emails: ['last-step@example.test'] },
      position: { tableIndex: 79, sourceIndex: 0, keyIndex: 0, cursor: null },
    });
    expect(await t.run((ctx) => ctx.db.get(userId))).toBeNull();
  });

  it('finishes a deletion already paused on its last error report', async () => {
    const t = makeConvexTest();
    const { userId, errorId } = await seed(t, true);
    vi.useFakeTimers();
    try {
      await t.mutation(internal.accountData.eraseStep, {
        subject: { userId, emails: ['continuation@example.test'] },
        position: OLD_ERROR_POSITION,
      });
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(await t.run((ctx) => ctx.db.get(errorId))).toBeNull();
      expect(await t.run((ctx) => ctx.db.get(userId))).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('continues an existing export on the same table after earlier tables disappear', async () => {
    const t = makeConvexTest();
    const { userId, errorId } = await seed(t);
    const result = await t.withIdentity({ subject: userId }).query(api.accountData.exportPage, {
      position: OLD_ERROR_POSITION,
    });
    expect(result.table).toBe('errorLogs');
    expect(result.rows).toEqual([expect.objectContaining({ _id: errorId, errorMessage: 'Synthetic retained report' })]);
  });
});

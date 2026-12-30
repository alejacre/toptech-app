// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ConvexError } from 'convex/values';
import type { Id } from '../../../convex/_generated/dataModel';
import { getOwned, requireOwned } from '../../../convex/lib/ownership';
import { makeConvexTest } from '../_convex-test-setup';

describe('getOwned / requireOwned', () => {
  it('returns only the caller’s row of the named table', async () => {
    const t = makeConvexTest();
    await t.run(async (ctx) => {
      const me = await ctx.db.insert('users', { email: 'me@example.com' });
      const other = await ctx.db.insert('users', { email: 'other@example.com' });
      const now = Date.now();
      const mine = await ctx.db.insert('networkingContacts', {
        userId: me,
        name: 'Ana',
        source: 'manual',
        createdAt: now,
        updatedAt: now,
      });
      const theirs = await ctx.db.insert('networkingContacts', {
        userId: other,
        name: 'Bo',
        source: 'manual',
        createdAt: now,
        updatedAt: now,
      });

      expect((await getOwned(ctx, 'networkingContacts', mine, me))?._id).toBe(mine);
      expect(await getOwned(ctx, 'networkingContacts', theirs, me)).toBeNull();
      expect(await getOwned(ctx, 'networkingContacts', null, me)).toBeNull();
      // An id of another table never passes as this table's row.
      expect(await getOwned(ctx, 'jobApplications', mine as unknown as Id<'jobApplications'>, me)).toBeNull();
      await expect(requireOwned(ctx, 'networkingContacts', theirs, me)).rejects.toThrow(ConvexError);
      await expect(requireOwned(ctx, 'networkingContacts', theirs, me, 'Contact not found')).rejects.toThrow(
        'Contact not found',
      );
    });
  });
});

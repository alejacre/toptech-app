// @vitest-environment node
/**
 * Pins the institutional-reader and student-membership rules each caller
 * applies today. They differ for ambiguous membership histories, which
 * is an owner decision (see the W9 untangle report): `count: 'active'`
 * (b2bMcp, organizationProgress) ignores inactive rows; `count: 'all'`
 * (cohort progress reads) refuses any second row.
 */
import { describe, expect, it } from 'vitest';
import type { MutationCtx } from '../../../convex/_generated/server';
import {
  getActiveB2bMemberships,
  hasActiveStudentMembership,
  institutionalReaderMembership,
} from '../../../convex/lib/organizationAuth';
import {
  B2B_READER_ROLES,
  ENROLLMENT_STATUS_TRANSITIONS,
  isB2bReaderRole,
} from '../../../convex/lib/organizationRules';
import { makeConvexTest } from '../_convex-test-setup';

type Row = { role: 'org_admin' | 'coordinator' | 'student'; status: 'invited' | 'active' | 'suspended' | 'revoked' };

async function seed(ctx: MutationCtx, rows: Row[], orgStatus: 'active' | 'archived' = 'active') {
  const now = Date.now();
  const userId = await ctx.db.insert('users', { email: 'reader@test.com', name: 'Reader', createdAt: now });
  const organizationId = await ctx.db.insert('organizations', {
    name: 'Org',
    slug: `org-${Math.random()}`,
    status: orgStatus,
    ownerUserId: userId,
    isActive: orgStatus === 'active',
    createdBy: userId,
    createdAt: now,
    updatedAt: now,
  });
  for (const row of rows) {
    await ctx.db.insert('organizationMemberships', {
      organizationId,
      email: 'reader@test.com',
      userId,
      ...row,
      invitedBy: userId,
      invitedAt: now,
      updatedAt: now,
    });
  }
  return { userId, organizationId };
}

async function outcome(rows: Row[], count: 'active' | 'all') {
  const t = makeConvexTest();
  return t.run(async (ctx) => {
    const { userId, organizationId } = await seed(ctx, rows);
    const reader = await institutionalReaderMembership(ctx, organizationId, userId, count);
    return reader.ok ? reader.role : reader.reason;
  });
}

const activeCoordinator: Row = { role: 'coordinator', status: 'active' };
const revokedStudent: Row = { role: 'student', status: 'revoked' };

describe('institutional reader', () => {
  it('is an active org_admin or coordinator only', async () => {
    expect(B2B_READER_ROLES).toEqual(['org_admin', 'coordinator']);
    expect(isB2bReaderRole('student')).toBe(false);
    expect(await outcome([{ role: 'org_admin', status: 'active' }], 'active')).toBe('org_admin');
    expect(await outcome([activeCoordinator], 'all')).toBe('coordinator');
    expect(await outcome([{ role: 'student', status: 'active' }], 'active')).toBe('role');
    expect(await outcome([{ role: 'coordinator', status: 'suspended' }], 'active')).toBe('membership');
    expect(await outcome([], 'all')).toBe('membership');
  });

  it("'active' ignores inactive history; 'all' refuses it", async () => {
    expect(await outcome([activeCoordinator, revokedStudent], 'active')).toBe('coordinator');
    expect(await outcome([activeCoordinator, revokedStudent], 'all')).toBe('membership');
  });

  it('refuses two active memberships under either count', async () => {
    const twoActive: Row[] = [activeCoordinator, { role: 'org_admin', status: 'active' }];
    expect(await outcome(twoActive, 'active')).toBe('membership');
    expect(await outcome(twoActive, 'all')).toBe('membership');
  });

  it('getActiveB2bMemberships skips ambiguous and archived organizations', async () => {
    const t = makeConvexTest();
    const counts = await t.run(async (ctx) => {
      const single = await seed(ctx, [activeCoordinator, revokedStudent]);
      const ambiguous = await seed(ctx, [activeCoordinator, { role: 'org_admin', status: 'active' }]);
      const archived = await seed(ctx, [activeCoordinator], 'archived');
      return Promise.all(
        [single, ambiguous, archived].map(async ({ userId }) => (await getActiveB2bMemberships(ctx, userId)).length),
      );
    });
    expect(counts).toEqual([1, 0, 0]);
  });
});

describe('active student membership', () => {
  async function student(rows: Row[], count: 'active' | 'all') {
    const t = makeConvexTest();
    return t.run(async (ctx) => {
      const { userId, organizationId } = await seed(ctx, rows);
      return hasActiveStudentMembership(ctx, organizationId, userId, count);
    });
  }

  it("'active' (organizationProgress) ignores inactive rows; 'all' (cohort reads) does not", async () => {
    const rows: Row[] = [
      { role: 'student', status: 'active' },
      { role: 'coordinator', status: 'revoked' },
    ];
    expect(await student(rows, 'active')).toBe(true);
    expect(await student(rows, 'all')).toBe(false);
    expect(await student([{ role: 'student', status: 'suspended' }], 'active')).toBe(false);
  });
});

describe('enrollment transitions', () => {
  it('never leave a removed enrollment and never go back to invited', () => {
    expect(ENROLLMENT_STATUS_TRANSITIONS.removed).toEqual([]);
    for (const targets of Object.values(ENROLLMENT_STATUS_TRANSITIONS)) expect(targets).not.toContain('invited');
  });
});

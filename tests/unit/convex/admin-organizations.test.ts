// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { asUser, makeConvexTest, type ConvexTestHarness } from '../_convex-test-setup';

async function seedUsers(t: ConvexTestHarness) {
  return t.run(async (ctx) => {
    const adminId = await ctx.db.insert('users', {
      email: 'admin@toptech.es',
      isAdmin: true,
    });
    const ownerId = await ctx.db.insert('users', {
      email: 'Alex.Owner@gmail.com',
      normalizedEmail: 'alex.owner@gmail.com',
      name: 'Alex Owner',
    });
    const userId = await ctx.db.insert('users', {
      email: 'regular.user@gmail.com',
    });
    return { adminId, ownerId, userId };
  });
}

describe('admin B2B organization provisioning', () => {
  it('denies unauthenticated and non-admin callers on both operations', async () => {
    const t = makeConvexTest();
    const { userId } = await seedUsers(t);

    await expect(t.query(api.admin.listOrganizations, {})).rejects.toThrow(/Not authenticated/);
    await expect(
      t.mutation(api.admin.createOrganization, {
        name: 'Central University',
        slug: 'central-university',
        ownerEmail: 'alex.owner@gmail.com',
      }),
    ).rejects.toThrow(/Not authenticated/);

    await expect(asUser(t, userId).query(api.admin.listOrganizations, {})).rejects.toThrow(/Not authorized/);
    await expect(
      asUser(t, userId).mutation(api.admin.createOrganization, {
        name: 'Central University',
        slug: 'central-university',
        ownerEmail: 'alex.owner@gmail.com',
      }),
    ).rejects.toThrow(/Not authorized/);
  });

  it('creates the organization for an existing account with an active owner membership', async () => {
    const t = makeConvexTest();
    const { adminId, ownerId } = await seedUsers(t);

    const result = await asUser(t, adminId).mutation(api.admin.createOrganization, {
      name: ' Central University ',
      slug: 'central-university',
      ownerEmail: ' alex.owner@gmail.com ',
    });

    expect(result).toMatchObject({
      name: 'Central University',
      slug: 'central-university',
      ownerUserId: ownerId,
      ownerEmail: 'alex.owner@gmail.com',
    });

    const stored = await t.run(async (ctx) => ({
      organization: await ctx.db.get(result.organizationId),
      membership: await ctx.db.get(result.membershipId),
    }));
    expect(stored.organization).toMatchObject({
      ownerUserId: ownerId,
      createdBy: adminId,
      status: 'active',
    });
    expect(stored.membership).toMatchObject({
      organizationId: result.organizationId,
      userId: ownerId,
      email: 'alex.owner@gmail.com',
      role: 'org_admin',
      status: 'active',
      invitedBy: adminId,
    });
  });

  it('rejects missing owner accounts and duplicate normalized slugs', async () => {
    const t = makeConvexTest();
    const { adminId } = await seedUsers(t);
    const admin = asUser(t, adminId);

    await expect(
      admin.mutation(api.admin.createOrganization, {
        name: 'Missing Owner',
        slug: 'missing-owner',
        ownerEmail: 'missing.owner@gmail.com',
      }),
    ).rejects.toThrow(/must already have/);

    await admin.mutation(api.admin.createOrganization, {
      name: 'First Organization',
      slug: 'shared-admin-slug',
      ownerEmail: 'alex.owner@gmail.com',
    });
    await expect(
      admin.mutation(api.admin.createOrganization, {
        name: 'Second Organization',
        slug: 'SHARED-ADMIN-SLUG',
        ownerEmail: 'alex.owner@gmail.com',
      }),
    ).rejects.toThrow(/already exists/);
  });

  it('accepts an existing account even when its address would fail new-email anti-abuse checks', async () => {
    const t = makeConvexTest();
    const { adminId } = await seedUsers(t);
    await t.run((ctx) =>
      ctx.db.insert('users', {
        email: 'test@gmail.com',
        normalizedEmail: 'test@gmail.com',
      }),
    );

    await expect(
      asUser(t, adminId).mutation(api.admin.createOrganization, {
        name: 'Internal Test Program',
        slug: 'internal-test-program',
        ownerEmail: 'test@gmail.com',
      }),
    ).resolves.toMatchObject({ ownerEmail: 'test@gmail.com' });
  });

  it('lists bounded operational summaries without granting the admin tenant membership', async () => {
    const t = makeConvexTest();
    const { adminId, ownerId } = await seedUsers(t);
    const admin = asUser(t, adminId);

    const first = await admin.mutation(api.admin.createOrganization, {
      name: 'First Organization',
      slug: 'first-organization',
      ownerEmail: 'alex.owner@gmail.com',
    });
    await admin.mutation(api.admin.createOrganization, {
      name: 'Second Organization',
      slug: 'second-organization',
      ownerEmail: 'alex.owner@gmail.com',
    });
    await t.run(async (ctx) => {
      await ctx.db.insert('cohorts', {
        organizationId: first.organizationId,
        name: 'September Cohort',
        status: 'active',
        createdBy: ownerId,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });

    const rows = await admin.query(api.admin.listOrganizations, { limit: 1 });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      name: 'Second Organization',
      owner: {
        userId: ownerId,
        email: 'Alex.Owner@gmail.com',
        name: 'Alex Owner',
      },
      activeMemberCount: 1,
      cohortCount: 0,
    });

    const adminMemberships = await t.run((ctx) =>
      ctx.db
        .query('organizationMemberships')
        .withIndex('by_user', (q) => q.eq('userId', adminId))
        .collect(),
    );
    expect(adminMemberships).toEqual([]);
  });
});

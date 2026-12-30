import type { Id } from '../../../convex/_generated/dataModel';
import { makeConvexTest } from '../_convex-test-setup';

type TestHarness = ReturnType<typeof makeConvexTest>;

export async function seedOrganization(
  t: TestHarness,
  ownerId: Id<'users'>,
  args: { name: string; slug: string },
): Promise<Id<'organizations'>> {
  return t.run(async (ctx) => {
    const owner = await ctx.db.get(ownerId);
    if (!owner?.email) throw new Error('Test owner must have an email');

    const now = Date.now();
    const organizationId = await ctx.db.insert('organizations', {
      name: args.name,
      slug: args.slug,
      status: 'active',
      ownerUserId: ownerId,
      createdBy: ownerId,
      createdAt: now,
      updatedAt: now,
    });
    await ctx.db.insert('organizationMemberships', {
      organizationId,
      email: owner.email.toLowerCase().trim(),
      userId: ownerId,
      role: 'org_admin',
      status: 'active',
      invitedBy: ownerId,
      invitedAt: now,
      acceptedAt: now,
      updatedAt: now,
    });
    return organizationId;
  });
}

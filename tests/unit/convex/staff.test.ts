// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';

async function seedStaff() {
  const t = makeConvexTest();
  const seeded = await t.run(async (ctx) => {
    const adminId = await ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true });
    const userId = await ctx.db.insert('users', { email: 'user@example.com' });
    const ids = [];
    for (const [order, name] of ['Ada', 'Grace', 'Linus'].entries()) {
      ids.push(
        await ctx.db.insert('staff', {
          quote: `Quote ${name}`,
          name,
          role: 'Engineer',
          isActive: true,
          order,
          createdAt: Date.now(),
          updatedAt: Date.now(),
        }),
      );
    }
    return { adminId, userId, ids };
  });
  return { t, ...seeded };
}

describe('staff.reorder', () => {
  it('rejects non-admin callers', async () => {
    const { t, userId, ids } = await seedStaff();
    await expect(t.withIdentity({ subject: userId }).mutation(api.staff.reorder, { ids })).rejects.toThrow(
      /Not authorized/,
    );
  });

  it('rejects duplicate or partial reorder lists', async () => {
    const { t, adminId, ids } = await seedStaff();
    const asAdmin = t.withIdentity({ subject: adminId });

    await expect(asAdmin.mutation(api.staff.reorder, { ids: [ids[0], ids[0], ids[2]] })).rejects.toThrow(
      /duplicate ids/,
    );
    await expect(asAdmin.mutation(api.staff.reorder, { ids: ids.slice(0, 2) })).rejects.toThrow(
      /every current testimonial/,
    );
  });

  it('persists one complete deterministic order', async () => {
    const { t, adminId, ids } = await seedStaff();
    const reordered = [ids[2], ids[0], ids[1]];

    await t.withIdentity({ subject: adminId }).mutation(api.staff.reorder, { ids: reordered });

    const rows = await t.run((ctx) => ctx.db.query('staff').withIndex('by_order').collect());
    expect(rows.map(({ _id }) => _id)).toEqual(reordered);
    expect(rows.map(({ order }) => order)).toEqual([0, 1, 2]);
  });
});

describe('staff.list', () => {
  it('is admin-only: the only readers are the admin panel and admin MCP tools', async () => {
    const { t, adminId, userId } = await seedStaff();
    await expect(t.query(api.staff.list, {})).rejects.toThrow();
    await expect(t.withIdentity({ subject: userId }).query(api.staff.list, {})).rejects.toThrow(/Not authorized/);
    expect(await t.withIdentity({ subject: adminId }).query(api.staff.list, {})).toHaveLength(3);
  });
});

describe('staff.create', () => {
  it('appends after the highest existing order', async () => {
    const { t, adminId } = await seedStaff();
    const asAdmin = t.withIdentity({ subject: adminId });
    const args = { quote: 'Quote', name: 'Margaret', role: 'Engineer', isActive: true };

    const first = await asAdmin.mutation(api.staff.create, args);
    const second = await asAdmin.mutation(api.staff.create, { ...args, name: 'Barbara' });

    const rows = await t.run(async (ctx) => [await ctx.db.get(first), await ctx.db.get(second)]);
    expect(rows.map((row) => row?.order)).toEqual([3, 4]);
  });
});

describe('staff.update', () => {
  it('clears company and image sent as null and keeps fields left out', async () => {
    const { t, adminId, ids } = await seedStaff();
    const asAdmin = t.withIdentity({ subject: adminId });
    await asAdmin.mutation(api.staff.update, { id: ids[0], company: 'Acme', image: '/images/staff/ada.webp' });

    await asAdmin.mutation(api.staff.update, { id: ids[0], role: 'Lead' });
    expect(await t.run((ctx) => ctx.db.get(ids[0]))).toMatchObject({
      role: 'Lead',
      company: 'Acme',
      image: '/images/staff/ada.webp',
    });

    await asAdmin.mutation(api.staff.update, { id: ids[0], company: null, image: null });
    const row = await t.run((ctx) => ctx.db.get(ids[0]));
    expect(row).not.toHaveProperty('company');
    expect(row).not.toHaveProperty('image');
    expect(row?.role).toBe('Lead');
  });
});

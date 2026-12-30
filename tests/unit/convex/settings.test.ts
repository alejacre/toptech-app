// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { SETTINGS } from '../../../convex/lib/settingsRegistry';
import { makeConvexTest } from '../_convex-test-setup';

async function seedUsers() {
  const t = makeConvexTest();
  const { adminId, userId } = await t.run(async (ctx) => ({
    adminId: await ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }),
    userId: await ctx.db.insert('users', { email: 'user@example.com' }),
  }));
  return { t, adminId, userId };
}

describe('settings.getAll', () => {
  it('rejects unauthenticated and non-admin callers', async () => {
    const { t, userId } = await seedUsers();

    await expect(t.query(api.settings.getAll, {})).rejects.toThrow(/Not authenticated/);
    await expect(t.withIdentity({ subject: userId }).query(api.settings.getAll, {})).rejects.toThrow(/Not authorized/);
  });

  it('lists every registered setting at its default, and a stored value over it', async () => {
    const { t, adminId } = await seedUsers();
    const admin = t.withIdentity({ subject: adminId });
    expect(await admin.query(api.settings.getAll, {})).toEqual(
      Object.fromEntries(Object.entries(SETTINGS).map(([key, spec]) => [key, spec.default])),
    );
    expect(Object.keys(SETTINGS)).toContain('newsletter.pendingPurgeEnabled');

    await t.run((ctx) =>
      Promise.all([
        ctx.db.insert('settings', { key: 'newsletter.pendingPurgeEnabled', value: true, updatedAt: 1 }),
        // A key nothing reads any more: kept in the table, no longer listed.
        ctx.db.insert('settings', { key: 'hero.stat1.label', value: 'CVs analizados', updatedAt: 1 }),
      ]),
    );
    const result = await admin.query(api.settings.getAll, {});
    expect(result['newsletter.pendingPurgeEnabled']).toBe(true);
    expect(result).not.toHaveProperty('hero.stat1.label');
  });
});

describe('settings writes', () => {
  it('refuse unknown keys and values of the wrong type, writing nothing', async () => {
    const { t, adminId } = await seedUsers();
    const admin = t.withIdentity({ subject: adminId });

    await expect(admin.mutation(api.settings.set, { key: 'rateLimit.default.maxRequests', value: 15 })).rejects.toThrow(
      /Unknown setting/,
    );
    await expect(
      admin.mutation(api.settings.set, { key: 'cleanup.purgeUnreferencedUploads', value: 'true' }),
    ).rejects.toThrow(/Invalid value/);
    await expect(
      admin.mutation(api.settings.setMultiple, {
        settings: [
          { key: 'cleanup.purgeUnreferencedUploads', value: true },
          { key: 'newsletter.pendingPurgeEnabled', value: 1 },
        ],
      }),
    ).rejects.toThrow(/Invalid value/);
    await expect(admin.mutation(api.settings.reset, { key: 'session.userMaxAge' })).rejects.toThrow(/Unknown setting/);
    expect(await t.run((ctx) => ctx.db.query('settings').collect())).toEqual([]);
  });

  it('store a valid value and reset it to the default', async () => {
    const { t, adminId } = await seedUsers();
    const admin = t.withIdentity({ subject: adminId });

    await admin.mutation(api.settings.setMultiple, {
      settings: [{ key: 'cleanup.purgeUnreferencedUploads', value: true }],
    });
    expect((await admin.query(api.settings.getAll, {}))['cleanup.purgeUnreferencedUploads']).toBe(true);

    await admin.mutation(api.settings.reset, { key: 'cleanup.purgeUnreferencedUploads' });
    expect((await admin.query(api.settings.getAll, {}))['cleanup.purgeUnreferencedUploads']).toBe(false);
  });
});

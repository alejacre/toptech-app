// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';

describe('admin-managed user placeholders', () => {
  async function seedAdmin() {
    const t = makeConvexTest();
    const adminId = await t.run((ctx) =>
      ctx.db.insert('users', {
        email: 'admin-placeholders@example.com',
        normalizedEmail: 'admin-placeholders@example.com',
        isAdmin: true,
      }),
    );
    return { t, asAdmin: t.withIdentity({ subject: adminId as string }) };
  }

  it('creates an admin placeholder with literal and canonical email forms', async () => {
    const { t, asAdmin } = await seedAdmin();

    const result = await asAdmin.mutation(api.users.setAdmin, {
      email: '  Admin.Placeholder+Ops@Example.com  ',
      isAdmin: true,
    });

    expect(result).toEqual({ success: true, created: true });
    const created = await t.run((ctx) =>
      ctx.db
        .query('users')
        .withIndex('email', (q) => q.eq('email', 'admin.placeholder+ops@example.com'))
        .unique(),
    );
    expect(created).toMatchObject({
      email: 'admin.placeholder+ops@example.com',
      normalizedEmail: 'admin.placeholder@example.com',
      isAdmin: true,
    });
  });

  it('creates a tester placeholder with a canonical normalizedEmail', async () => {
    const { t, asAdmin } = await seedAdmin();

    await asAdmin.mutation(api.users.setTester, {
      email: 'Tester.Placeholder+Trial@Example.com',
      isTester: true,
    });

    const created = await t.run((ctx) =>
      ctx.db
        .query('users')
        .withIndex('email', (q) => q.eq('email', 'tester.placeholder+trial@example.com'))
        .unique(),
    );
    expect(created).toMatchObject({
      normalizedEmail: 'tester.placeholder@example.com',
      isTester: true,
    });
    expect(created?.testerActivatedAt).toBeTypeOf('number');
  });

  it('creates an MCP placeholder with a canonical normalizedEmail', async () => {
    const { t, asAdmin } = await seedAdmin();

    await asAdmin.mutation(api.users.setMcpRole, {
      email: 'Mcp.Placeholder+Finance@Example.com',
      role: 'finance',
    });

    const created = await t.run((ctx) =>
      ctx.db
        .query('users')
        .withIndex('email', (q) => q.eq('email', 'mcp.placeholder+finance@example.com'))
        .unique(),
    );
    expect(created).toMatchObject({
      normalizedEmail: 'mcp.placeholder@example.com',
      mcpRole: 'finance',
    });
  });

  it('reuses one unambiguous canonical account instead of creating an alias', async () => {
    const { t, asAdmin } = await seedAdmin();
    const userId = await t.run((ctx) =>
      ctx.db.insert('users', {
        email: 'canonical.owner+first@example.com',
        normalizedEmail: 'canonical.owner@example.com',
      }),
    );

    const result = await asAdmin.mutation(api.users.setTester, {
      email: 'Canonical.Owner+Second@Example.com',
      isTester: true,
    });

    expect(result).toEqual({ success: true, created: false });
    const users = await t.run((ctx) => ctx.db.query('users').collect());
    expect(users).toHaveLength(2);
    expect(await t.run((ctx) => ctx.db.get(userId))).toMatchObject({
      isTester: true,
      normalizedEmail: 'canonical.owner@example.com',
    });
  });

  it('fails every access mutation closed on legacy canonical collisions', async () => {
    const { t, asAdmin } = await seedAdmin();
    const collisionIds = await t.run((ctx) =>
      Promise.all([
        ctx.db.insert('users', { email: 'collision@example.com' }),
        ctx.db.insert('users', { email: 'collision+legacy@example.com' }),
      ]),
    );

    const attempts = [
      () => asAdmin.mutation(api.users.setAdmin, { email: 'collision+new@example.com', isAdmin: true }),
      () => asAdmin.mutation(api.users.setTester, { email: 'collision+new@example.com', isTester: true }),
      () => asAdmin.mutation(api.users.setMcpRole, { email: 'collision+new@example.com', role: 'support' }),
    ];
    for (const attempt of attempts) {
      await expect(attempt()).rejects.toThrow('Canonical email is claimed by multiple users');
    }

    const state = await t.run(async (ctx) => ({
      users: await ctx.db.query('users').collect(),
      collisions: await Promise.all(collisionIds.map((id) => ctx.db.get(id))),
    }));
    expect(state.users).toHaveLength(3);
    for (const collision of state.collisions) {
      expect(collision?.normalizedEmail).toBeUndefined();
      expect(collision?.isAdmin).toBeUndefined();
      expect(collision?.isTester).toBeUndefined();
      expect(collision?.mcpRole).toBeUndefined();
    }
  });
  it('resolves keyed accounts through the index past the legacy scan bound', async () => {
    const { t, asAdmin } = await seedAdmin();
    const targetId = await t.run(async (ctx) => {
      for (let i = 0; i < 5_001; i++) {
        await ctx.db.insert('users', {
          email: `bulk-${i}@example.com`,
          normalizedEmail: `bulk-${i}@example.com`,
          canonicalEmailKey: `bulk-${i}@example.com`,
        });
      }
      // A legacy collision-style row: no normalizedEmail, only the maintained key.
      return ctx.db.insert('users', { email: 'target+old@example.com', canonicalEmailKey: 'target@example.com' });
    });

    const result = await asAdmin.mutation(api.users.setTester, { email: 'Target@Example.com', isTester: true });

    expect(result).toEqual({ success: true, created: false });
    expect(await t.run((ctx) => ctx.db.get(targetId))).toMatchObject({ isTester: true });
  });

  it('writes the canonical email key on placeholders it creates', async () => {
    const { t, asAdmin } = await seedAdmin();
    await asAdmin.mutation(api.users.setMcpRole, { email: 'New.Ops+Mcp@Example.com', role: 'support' });
    const created = await t.run((ctx) =>
      ctx.db
        .query('users')
        .withIndex('email', (q) => q.eq('email', 'new.ops+mcp@example.com'))
        .unique(),
    );
    expect(created?.canonicalEmailKey).toBe('new.ops@example.com');
  });
});

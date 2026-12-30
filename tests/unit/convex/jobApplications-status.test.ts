// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';

async function setup() {
  const t = makeConvexTest();
  const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'user@test.com' }));
  return { t, userId, asUser: t.withIdentity({ subject: userId as string }) };
}

describe('jobApplications wishlist → saved merge', () => {
  it('stores wishlist sent by older clients as saved', async () => {
    const { t, asUser } = await setup();
    const id = await asUser.mutation(api.jobApplications.create, {
      company: 'Acme',
      role: 'Engineer',
      status: 'wishlist',
    });
    expect((await t.run((ctx) => ctx.db.get(id)))?.status).toBe('saved');

    await asUser.mutation(api.jobApplications.updateStatus, { id, status: 'applied' });
    await asUser.mutation(api.jobApplications.updateStatus, { id, status: 'wishlist' });
    expect((await t.run((ctx) => ctx.db.get(id)))?.status).toBe('saved');

    await asUser.mutation(api.jobApplications.update, { id, status: 'wishlist' });
    expect((await t.run((ctx) => ctx.db.get(id)))?.status).toBe('saved');
  });

  it('persists the referral flag on create and update', async () => {
    const { t, asUser } = await setup();
    const id = await asUser.mutation(api.jobApplications.create, {
      company: 'Acme',
      role: 'Engineer',
      status: 'applied',
      referral: true,
    });
    expect((await t.run((ctx) => ctx.db.get(id)))?.referral).toBe(true);

    await asUser.mutation(api.jobApplications.update, { id, referral: false });
    expect((await t.run((ctx) => ctx.db.get(id)))?.referral).toBe(false);
  });
});

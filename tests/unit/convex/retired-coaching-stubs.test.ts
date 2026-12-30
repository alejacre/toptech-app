// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';

/**
 * Coaching ended on 24/11/2026. Tabs still running the previous frontend call
 * these until they reload; they must answer like "nothing to show" and never
 * record a session. Remove with the stubs after 2026-12-31 (#304).
 */
describe('retired coaching stubs', () => {
  async function signedIn() {
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'ana@example.com' }));
    return { t, asUser: t.withIdentity({ subject: userId as string }) };
  }

  it('answer "no sessions" and "no check-in" with null, signed in or not', async () => {
    const { t, asUser } = await signedIn();
    await expect(asUser.query(api.coachingSessions.getMine, {})).resolves.toBeNull();
    await expect(asUser.query(api.lauraCheckIns.getMine, {})).resolves.toBeNull();
    await expect(t.query(api.coachingSessions.getMine, {})).resolves.toBeNull();
    await expect(t.query(api.lauraCheckIns.getMine, {})).resolves.toBeNull();
  });

  it('refuses a session request and writes nothing', async () => {
    const { t, asUser } = await signedIn();
    await expect(asUser.mutation(api.coachingSessions.request, {})).rejects.toThrow(
      'Las sesiones ya no están disponibles',
    );
    const rows = await t.run((ctx) => ctx.db.query('coachingSessionRequests').collect());
    expect(rows).toEqual([]);
  });
});

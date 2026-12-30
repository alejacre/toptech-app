/**
 * Shared factory for convex-test instances.
 *
 * Our test files live under `tests/` (not inside `convex/`), so we must pass
 * the module map explicitly — convex-test can't auto-discover it via its
 * default `import.meta.glob("../convex/**\/*.*s")` pattern.
 *
 * Usage:
 *   import { makeConvexTest } from '../_convex-test-setup';
 *
 *   describe('my handler', () => {
 *     it('does a thing', async () => {
 *       const t = makeConvexTest();
 *       await t.run(async (ctx) => { ctx.db.insert('users', {...}); });
 *       const result = await t.mutation(api.my.handler, { ... });
 *       expect(result).toBe(...);
 *     });
 *   });
 */
import { convexTest } from 'convex-test';
import type { WithoutSystemFields } from 'convex/server';
import type { Doc, Id } from '../../convex/_generated/dataModel';
import schema from '../../convex/schema';
import { inAudience } from '../../convex/lib/newsletterAudience';
import { UNSUBSCRIBE_TOKEN_TTL_MS } from '../../convex/lib/unsubscribeTokens';

// Plain glob (no extglob): Vite 8 dropped `!(*.*.*)` support, which silently
// excluded `convex/_generated` and broke every convex-test suite. Filter the
// keys here instead — declaration files and test files must stay out of the
// module map, everything else (including `_generated`) must be in it.
const allModules = import.meta.glob('../../convex/**/*.{ts,js,mts,mjs}');
const modules = Object.fromEntries(
  Object.entries(allModules).filter(([path]) => {
    const file = path.split('/').pop() ?? '';
    return !file.startsWith('.') && !/\.(d|test|spec)\.[^.]+$/.test(file);
  }),
);

export function makeConvexTest() {
  return convexTest(schema, modules);
}

export type ConvexTestHarness = ReturnType<typeof makeConvexTest>;

/** Bridge secret the suites put in `STRIPE_WEBHOOK_BRIDGE_SECRET`; each suite still sets and clears the env itself. */
export const TEST_BRIDGE_SECRET = 'test-bridge-secret';

/** The harness signed in as `userId`: `getAuthUserId` reads the user id from `subject`. */
export function asUser(t: ConvexTestHarness, userId: Id<'users'>) {
  return t.withIdentity({ subject: userId as string });
}

/** Insert a user and return its id plus the harness signed in as that user. */
export async function seedSignedInUser(
  t: ConvexTestHarness,
  fields: WithoutSystemFields<Doc<'users'>> = { email: 'user@example.com' },
) {
  const userId = await t.run((ctx) => ctx.db.insert('users', fields));
  return { userId, asUser: asUser(t, userId) };
}

/** Who an edition with no segment list goes to: active subscribers with valid marketing consent. */
export async function newsletterRecipients(t: ConvexTestHarness): Promise<Array<{ email: string }>> {
  const rows = await t.run((ctx) => ctx.db.query('newsletterSubscribers').collect());
  return rows.filter((row) => inAudience(row)).map(({ email }) => ({ email }));
}

/** A newsletter unsubscribe link token for `email`, as an edition send mints it (valid for a year). */
export async function mintUnsubscribeToken(t: ConvexTestHarness, email: string): Promise<string> {
  const token = crypto.randomUUID();
  await t.run((ctx) =>
    ctx.db.insert('newsletterUnsubscribeTokens', {
      email,
      token,
      createdAt: Date.now(),
      expiresAt: Date.now() + UNSUBSCRIBE_TOKEN_TTL_MS,
      used: false,
    }),
  );
  return token;
}

/**
 * Waits until the feature-row effects a save scheduled (`afterFeatureRowInserted`:
 * counts, first-use badge, milestone) have run. convex-test runs them on their
 * own 0 ms timer; with fake timers only 0 ms timers advance, so other scheduled
 * work (AI steps, emails) stays where the test put it.
 */
export async function runFeatureRowEffects(t: ConvexTestHarness): Promise<void> {
  const { vi } = await import('vitest');
  for (let attempt = 0; attempt < 50; attempt++) {
    await t.finishInProgressScheduledFunctions();
    const left = await t.run(async (ctx) =>
      (await ctx.db.system.query('_scheduled_functions').collect()).filter(
        (job) =>
          job.name === 'featureRowEffects:apply' && (job.state.kind === 'pending' || job.state.kind === 'inProgress'),
      ),
    );
    if (left.length === 0) return;
    if (vi.isFakeTimers()) vi.advanceTimersByTime(0);
    else await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error('Feature-row effects were scheduled but never ran');
}

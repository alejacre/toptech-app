// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { makeConvexTest } from '../_convex-test-setup';

const sendMock = vi.hoisted(() => vi.fn());

vi.mock('resend', () => ({
  Resend: class {
    emails = { send: sendMock };
  },
}));

// Small bounds so a test can cross them: 2 rows a page, 2 pages an action, 3 emails a day.
vi.mock('../../../convex/lib/followUpScan', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../convex/lib/followUpScan')>()),
  FOLLOW_UP_PAGE_SIZE: 2,
  MAX_FOLLOW_UP_PAGES: 2,
  FOLLOW_UP_DAILY_CAP: 3,
}));

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 25, 8, 30);

type T = ReturnType<typeof makeConvexTest>;

/**
 * Applications listed newest sent first, as the scan reads them: 'due' rows
 * are due a follow-up email, 'reminded' rows already had theirs.
 */
async function seed(t: T, rows: Array<{ kind: 'due' | 'reminded'; email?: string }>) {
  return t.run(async (ctx) => {
    const users = new Map<string, Id<'users'>>();
    const ids: Id<'jobApplications'>[] = [];
    for (const [i, { kind, email = 'tester@test.com' }] of rows.entries()) {
      let userId = users.get(email);
      if (!userId) {
        userId = await ctx.db.insert('users', { email });
        users.set(email, userId);
      }
      const appliedAt = NOW - 8 * DAY - i * 60_000;
      ids.push(
        await ctx.db.insert('jobApplications', {
          userId,
          company: `${kind} ${i}`,
          role: 'FE',
          status: 'applied',
          appliedAt,
          ...(kind === 'reminded' ? { followUpRemindedAt: NOW - DAY } : {}),
          createdAt: appliedAt,
          updatedAt: appliedAt,
        }),
      );
    }
    return ids;
  });
}

const sentTo = () => sendMock.mock.calls.map(([message]) => message.to as string);
const sentKeys = () => sendMock.mock.calls.map(([, options]) => options.idempotencyKey as string);
const scheduled = (t: T) => t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect());

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv('JOB_SEARCH_EMAILS_ENABLED', 'true');
  vi.stubEnv('JOB_SEARCH_EMAILS_ALLOWLIST', 'tester@test.com');
  vi.stubEnv('RESEND_API_KEY', 're_test');
  sendMock.mockReset();
  sendMock.mockResolvedValue({ data: { id: 'email_1' }, error: null, headers: {} });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('follow-up email scan', () => {
  it('hands the rest of the scan to a continuation when the page cap is hit, reaching a due row past it', async () => {
    const t = makeConvexTest();
    const ids = await seed(t, [
      { kind: 'reminded' },
      { kind: 'reminded' },
      { kind: 'reminded' },
      { kind: 'reminded' },
      { kind: 'due' },
    ]);

    const first = await t.action(internal.sendJobSearchEmails.runFollowUps, { now: NOW });
    expect(first).toMatchObject({ candidates: 0, sent: 0 });
    expect(await scheduled(t)).toHaveLength(1);

    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect(sentKeys()).toEqual([`follow-up:${ids[4]}`]);
  });

  it('ends the day at the daily cap, also across continuations', async () => {
    const t = makeConvexTest();
    // One due row in the first action's two pages, then the cap is hit with three more due rows behind it.
    const ids = await seed(t, [
      { kind: 'due' },
      { kind: 'reminded' },
      { kind: 'reminded' },
      { kind: 'reminded' },
      { kind: 'due' },
      { kind: 'due' },
      { kind: 'due' },
    ]);

    const first = await t.action(internal.sendJobSearchEmails.runFollowUps, { now: NOW });
    expect(first).toMatchObject({ sent: 1 });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(sentKeys()).toEqual([ids[0], ids[4], ids[5]].map((id) => `follow-up:${id}`));
    expect(await scheduled(t)).toHaveLength(1);
  });

  it('reads one page and schedules nothing while the emails are off', async () => {
    vi.stubEnv('JOB_SEARCH_EMAILS_ENABLED', 'false');
    const t = makeConvexTest();
    await seed(t, [{ kind: 'due' }, { kind: 'due' }, { kind: 'due' }, { kind: 'due' }, { kind: 'due' }]);

    const run = await t.action(internal.sendJobSearchEmails.runFollowUps, { now: NOW });
    // One page of 2 rows: the log still counts what is due there, nothing is sent or chained.
    expect(run).toMatchObject({ enabled: false, candidates: 2, allowed: 0, sent: 0 });
    expect(sendMock).not.toHaveBeenCalled();
    expect(await scheduled(t)).toHaveLength(0);
  });

  it('schedules nothing once the daily cap is reached', async () => {
    const t = makeConvexTest();
    await seed(t, [{ kind: 'due' }, { kind: 'due' }, { kind: 'due' }, { kind: 'due' }, { kind: 'due' }]);

    const run = await t.action(internal.sendJobSearchEmails.runFollowUps, { now: NOW });
    expect(run).toMatchObject({ sent: 3 });
    expect(await scheduled(t)).toEqual([]);
  });

  it('applies the allowlist before the daily cap, so other recipients do not push allowlisted ones out', async () => {
    const t = makeConvexTest();
    const ids = await seed(t, [
      { kind: 'due', email: 'a@other.com' },
      { kind: 'due', email: 'b@other.com' },
      { kind: 'due', email: 'c@other.com' },
      { kind: 'due' },
    ]);

    await t.action(internal.sendJobSearchEmails.runFollowUps, { now: NOW });
    expect(sentTo()).toEqual(['tester@test.com']);
    expect(sentKeys()).toEqual([`follow-up:${ids[3]}`]);
  });

  it('logs fixed codes only, never the provider or exception text', async () => {
    const t = makeConvexTest();
    await seed(t, [{ kind: 'due' }]);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      sendMock.mockRejectedValueOnce(new Error('socket hang up near a secret detail'));
      await t.action(internal.sendJobSearchEmails.runFollowUps, { now: NOW });
      expect(errors.mock.calls.map(([line]) => String(line))).toEqual([
        '[jobSearchEmails] follow-ups unconfirmed (network_error)',
      ]);
    } finally {
      errors.mockRestore();
    }
  });
});

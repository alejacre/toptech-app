// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { lastContactAt, pendingItems } from '../../../convex/lib/jobApplicationPending';

type Job = Parameters<typeof pendingItems>[0][number];

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.UTC(2026, 9, 21, 9);

const job = (overrides: Record<string, unknown>): Job =>
  ({ _id: 'j', company: 'Acme', role: 'Analyst', status: 'applied', appliedAt: NOW - DAY, ...overrides }) as Job;

describe('lastContactAt', () => {
  it('counts a status change and an interview as contact, not only the logged dates', () => {
    expect(lastContactAt({ appliedAt: NOW - 20 * DAY })).toBe(NOW - 20 * DAY);
    expect(
      lastContactAt({ appliedAt: NOW - 20 * DAY, statusHistory: [{ status: 'interviewing', at: NOW - 3 * DAY }] }),
    ).toBe(NOW - 3 * DAY);
    expect(lastContactAt({ appliedAt: NOW - 20 * DAY, interviewDates: [NOW - 10 * DAY, NOW - 2 * DAY] })).toBe(
      NOW - 2 * DAY,
    );
    expect(lastContactAt({})).toBeUndefined();
  });
});

describe('pendingItems', () => {
  it('flags an overdue next action first, then one due within two days', () => {
    const items = pendingItems(
      [
        job({ _id: 'soon', nextAction: 'Enviar prueba', nextActionDueAt: NOW + DAY }),
        job({ _id: 'late', nextAction: 'Llamar', nextActionDueAt: NOW - 2 * DAY }),
        job({ _id: 'far', nextAction: 'Más tarde', nextActionDueAt: NOW + 5 * DAY }),
      ],
      NOW,
    );
    expect(items.map((i) => [i.kind, i.jobId])).toEqual([
      ['next_action_overdue', 'late'],
      ['next_action_due', 'soon'],
    ]);
    expect(items[1]).toMatchObject({ action: 'Enviar prueba', at: NOW + DAY });
  });

  it('reminds an interview in the next 48 h and a thank-you note in the 24 h after one', () => {
    const items = pendingItems(
      [
        job({ _id: 'next', status: 'interviewing', interviewDates: [NOW + 20 * HOUR], interviewAt: NOW + 20 * HOUR }),
        job({ _id: 'done', status: 'interviewing', interviewDates: [NOW - 3 * HOUR], interviewAt: NOW - 3 * HOUR }),
        job({ _id: 'old', status: 'interviewing', interviewDates: [NOW - 3 * DAY], interviewAt: NOW - 3 * DAY }),
      ],
      NOW,
    );
    expect(items.map((i) => [i.kind, i.jobId])).toEqual([
      ['interview_soon', 'next'],
      ['thank_you', 'done'],
    ]);
  });

  it('suggests a follow-up after 7 days without contact, naming the contact', () => {
    const items = pendingItems(
      [
        job({ _id: 'quiet', appliedAt: NOW - 12 * DAY, contact: { name: 'Marta' } }),
        job({ _id: 'recent', appliedAt: NOW - 12 * DAY, lastInteractionAt: NOW - 2 * DAY }),
        job({ _id: 'saved', status: 'saved', appliedAt: undefined }),
      ],
      NOW,
    );
    expect(items).toEqual([
      { kind: 'follow_up', jobId: 'quiet', company: 'Acme', role: 'Analyst', contactName: 'Marta', days: 12 },
    ]);
  });

  it('does not suggest a follow-up when a next action is already planned', () => {
    const items = pendingItems(
      [job({ appliedAt: NOW - 12 * DAY, nextAction: 'Llamar', nextActionDueAt: NOW + 5 * DAY })],
      NOW,
    );
    expect(items).toEqual([]);
  });

  it('asks to decide on an offer with no outcome yet', () => {
    const items = pendingItems([job({ status: 'offer' }), job({ status: 'offer', offerOutcome: 'accepted' })], NOW);
    expect(items.map((i) => i.kind)).toEqual(['offer_pending']);
  });

  it('ignores rejected and closed applications', () => {
    const items = pendingItems(
      [
        job({ status: 'rejected', nextActionDueAt: NOW - DAY, appliedAt: NOW - 20 * DAY }),
        job({ status: 'closed', interviewAt: NOW + HOUR }),
      ],
      NOW,
    );
    expect(items).toEqual([]);
  });
});

describe('jobApplications.getMyPending', () => {
  it("returns only the caller's pending items and nothing when signed out", async () => {
    const { makeConvexTest } = await import('../_convex-test-setup');
    const { api } = await import('../../../convex/_generated/api');
    const t = makeConvexTest();
    const now = Date.now();
    const [me, other] = await t.run(async (ctx) => [
      await ctx.db.insert('users', { email: 'me@example.com' }),
      await ctx.db.insert('users', { email: 'other@example.com' }),
    ]);
    await t.run(async (ctx) => {
      for (const userId of [me, other]) {
        await ctx.db.insert('jobApplications', {
          userId,
          company: userId === me ? 'Mine' : 'Theirs',
          role: 'Analyst',
          status: 'applied',
          nextAction: 'Enviar prueba',
          nextActionDueAt: now + DAY,
          createdAt: now,
          updatedAt: now,
        });
      }
    });

    const items = await t.withIdentity({ subject: me as string }).query(api.jobApplications.getMyPending, {});
    expect(items.map((i) => [i.kind, i.company])).toEqual([['next_action_due', 'Mine']]);
    expect(await t.query(api.jobApplications.getMyPending, {})).toEqual([]);
  });
});

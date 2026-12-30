// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { internal } from '../../../convex/_generated/api';
import { renderDeadlineEmail, renderThankYouEmail } from '../../../convex/lib/jobSearchEmailTemplates';
import { makeConvexTest } from '../_convex-test-setup';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const UNSUB = 'https://www.toptech.es/unsubscribe?token=abc';

afterEach(() => vi.useRealTimers());

async function setup() {
  const t = makeConvexTest();
  const now = Date.now();
  const ids = await t.run(async (ctx) => {
    const active = await ctx.db.insert('users', { email: 'active@test.com', name: 'Ana López' });
    const optedOut = await ctx.db.insert('users', { email: 'out@test.com' });
    await ctx.db.insert('jobSearchPreferences', {
      userId: optedOut,
      dismissedActions: [],
      remindersOptOut: true,
      createdAt: 1,
      updatedAt: 1,
    });
    const jobs: Record<string, unknown> = {};
    for (const userId of [active, optedOut]) {
      const base = { userId, role: 'Analyst', createdAt: now - 9 * DAY, updatedAt: now - DAY };
      jobs[`due:${userId}`] = await ctx.db.insert('jobApplications', {
        ...base,
        company: 'Acme',
        status: 'applied',
        nextAction: 'Enviar la prueba técnica',
        nextActionDueAt: now + 20 * HOUR,
      });
      await ctx.db.insert('jobApplications', {
        ...base,
        company: 'Later',
        status: 'applied',
        nextAction: 'Más adelante',
        nextActionDueAt: now + 5 * DAY,
      });
      jobs[`thanks:${userId}`] = await ctx.db.insert('jobApplications', {
        ...base,
        company: 'Glovo',
        status: 'interviewing',
        interviewDates: [now - 4 * HOUR],
        interviewAt: now - 4 * HOUR,
        contact: { name: 'Marta' },
      });
      await ctx.db.insert('jobApplications', {
        ...base,
        company: 'Closed',
        status: 'rejected',
        nextActionDueAt: now + 10 * HOUR,
        interviewAt: now - 3 * HOUR,
      });
    }
    return { active };
  });
  return { t, now, ...ids };
}

describe('live-tracker reminder candidates', () => {
  it('reminds a next action due within 36 h once per due date, only to users who did not opt out', async () => {
    const { t, now, active } = await setup();
    const due = await t.query(internal.jobSearchReminders.deadlineCandidates, { now });
    expect(due).toEqual([
      expect.objectContaining({
        userId: active,
        email: 'active@test.com',
        company: 'Acme',
        action: 'Enviar la prueba técnica',
        dueAt: now + 20 * HOUR,
      }),
    ]);

    await t.mutation(internal.jobSearchReminders.markDeadlineReminded, { jobId: due[0].jobId, dueAt: due[0].dueAt });
    expect(await t.query(internal.jobSearchReminders.deadlineCandidates, { now })).toEqual([]);

    // Moving the deadline re-arms the reminder.
    await t.run((ctx) => ctx.db.patch(due[0].jobId, { nextActionDueAt: now + 30 * HOUR }));
    expect(await t.query(internal.jobSearchReminders.deadlineCandidates, { now })).toHaveLength(1);
  });

  it('suggests a thank-you note 2 to 26 h after an interview, once per interview', async () => {
    const { t, now } = await setup();
    const thanks = await t.query(internal.jobSearchReminders.thankYouCandidates, { now });
    expect(thanks).toEqual([
      expect.objectContaining({ email: 'active@test.com', company: 'Glovo', contactName: 'Marta' }),
    ]);
    await t.mutation(internal.jobSearchReminders.markThankYouReminded, {
      jobId: thanks[0].jobId,
      interviewAt: thanks[0].interviewAt,
    });
    expect(await t.query(internal.jobSearchReminders.thankYouCandidates, { now })).toEqual([]);
  });
});

describe('reminder edge cases from review', () => {
  it('still reminds a date-only deadline for today at the morning run', async () => {
    const t = makeConvexTest();
    const now = Date.UTC(2026, 9, 22, 7, 15);
    await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'a@test.com' });
      await ctx.db.insert('jobApplications', {
        userId,
        company: 'Acme',
        role: 'Analyst',
        status: 'applied',
        nextAction: 'Entregar prueba',
        nextActionDueAt: Date.UTC(2026, 9, 22),
        createdAt: 1,
        updatedAt: 1,
      });
    });
    expect(await t.query(internal.jobSearchReminders.deadlineCandidates, { now })).toHaveLength(1);
  });

  it('moves interviewAt to the next interview once one has passed, so later ones are reminded too', async () => {
    const t = makeConvexTest();
    const now = Date.now();
    const first = now - 2 * DAY;
    const second = now + DAY;
    const jobId = await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'a@test.com' });
      return ctx.db.insert('jobApplications', {
        userId,
        company: 'Glovo',
        role: 'Analyst',
        status: 'interviewing',
        interviewDates: [first, second],
        interviewAt: first,
        interviewRemindedFor: first,
        createdAt: 1,
        updatedAt: 1,
      });
    });

    await t.mutation(internal.jobSearchReminders.advancePastInterviews, { now });

    const job = await t.run((ctx) => ctx.db.get(jobId));
    expect(job?.interviewAt).toBe(second);
    expect(await t.query(internal.jobSearchReminders.interviewCandidates, { now })).toHaveLength(1);
  });

  it('walks the whole window, so old interviews with no later date never starve newer ones', async () => {
    vi.useFakeTimers();
    const t = makeConvexTest();
    const now = Date.now();
    const jobId = await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'a@test.com' });
      const base = {
        userId,
        company: 'Glovo',
        role: 'Analyst',
        status: 'interviewing' as const,
        createdAt: 1,
        updatedAt: 1,
      };
      // 200 past interviews with nothing after them, older than the one that has a next date.
      for (let i = 0; i < 200; i++) {
        const at = now - 20 * DAY + i * 60_000;
        await ctx.db.insert('jobApplications', { ...base, interviewDates: [at], interviewAt: at });
      }
      return ctx.db.insert('jobApplications', {
        ...base,
        interviewDates: [now - 2 * DAY, now + DAY],
        interviewAt: now - 2 * DAY,
      });
    });

    expect(await t.mutation(internal.jobSearchReminders.advancePastInterviews, { now })).toBe(0);
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect((await t.run((ctx) => ctx.db.get(jobId)))?.interviewAt).toBe(now + DAY);
  });
});

describe('live-tracker reminder emails', () => {
  const common = { appUrl: 'https://www.toptech.es', unsubscribeUrl: UNSUB, jobId: 'j1' };

  it('the deadline email names the action and links the application', () => {
    const email = renderDeadlineEmail({
      ...common,
      locale: 'es',
      name: 'Ana',
      company: 'Acme',
      role: 'Analyst',
      action: 'Entregar <la> prueba',
      dueAt: Date.UTC(2026, 9, 28),
    });
    expect(email.subject).toBe('Recuerda: Entregar <la> prueba (Acme)');
    expect(email.html).toContain('Entregar &lt;la&gt; prueba');
    expect(email.html).toContain('/applications?job=j1');
    expect(email.text).toContain(UNSUB);
  });

  it('the thank-you email names the contact and carries a template', () => {
    const email = renderThankYouEmail({
      ...common,
      locale: 'en',
      name: '',
      company: 'Glovo',
      role: 'Analyst',
      contactName: 'Marta',
    });
    expect(email.subject).toBe('Send Marta a thank-you note today');
    expect(email.text).toContain('Analyst');
    expect(email.html).toContain('/en/applications?job=j1');
    expect(email.html).toContain(`href="${UNSUB}"`);
  });
});

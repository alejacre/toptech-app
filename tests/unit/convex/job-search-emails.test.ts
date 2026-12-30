// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import {
  canSendJobSearchEmail,
  jobSearchEmailAllowlist,
  jobSearchEmailsEnabled,
  unsubscribeLinks,
} from '../../../convex/lib/jobSearchEmailGate';
import {
  renderDeadlineEmail,
  renderFollowUpEmail,
  renderInterviewReminderEmail,
  renderThankYouEmail,
  renderWeeklyPlanEmail,
  type EmailLocale,
  type RenderedEmail,
} from '../../../convex/lib/jobSearchEmailTemplates';
import type { Id } from '../../../convex/_generated/dataModel';
import { makeConvexTest } from '../_convex-test-setup';
import { allFollowUpCandidates } from '../../helpers/follow-up-candidates';
import { expectPresent } from '../../helpers/assertions';

const sendMock = vi.hoisted(() => vi.fn());

vi.mock('resend', () => ({
  Resend: class {
    emails = { send: sendMock };
  },
}));

const DAY = 24 * 60 * 60 * 1000;
const UNSUB = 'https://www.toptech.es/unsubscribe?token=abc';
const common = { appUrl: 'https://www.toptech.es', unsubscribeUrl: UNSUB };

describe('job-search email gate', () => {
  it('is off unless the flag is exactly "true"', () => {
    expect(jobSearchEmailsEnabled({})).toBe(false);
    expect(jobSearchEmailsEnabled({ JOB_SEARCH_EMAILS_ENABLED: '1' })).toBe(false);
    expect(jobSearchEmailsEnabled({ JOB_SEARCH_EMAILS_ENABLED: 'TRUE' })).toBe(false);
    expect(jobSearchEmailsEnabled({ JOB_SEARCH_EMAILS_ENABLED: 'true' })).toBe(true);
    expect(canSendJobSearchEmail('a@b.com', {})).toBe(false);
  });

  it('limits recipients to the allowlist when one is set', () => {
    const env = {
      JOB_SEARCH_EMAILS_ENABLED: 'true',
      JOB_SEARCH_EMAILS_ALLOWLIST: ' Tester@Example.com , qa@example.com',
    };
    expect(jobSearchEmailAllowlist(env)).toEqual(new Set(['tester@example.com', 'qa@example.com']));
    expect(canSendJobSearchEmail('tester@example.com', env)).toBe(true);
    expect(canSendJobSearchEmail('someone@else.com', env)).toBe(false);
    expect(canSendJobSearchEmail('someone@else.com', { JOB_SEARCH_EMAILS_ENABLED: 'true' })).toBe(true);
    expect(canSendJobSearchEmail(undefined, env)).toBe(false);
  });
});

describe('unsubscribe links', () => {
  it('points the List-Unsubscribe header at the RFC 8058 POST endpoint and the body at the confirm page', () => {
    expect(unsubscribeLinks('https://www.toptech.es', 'a b')).toEqual({
      page: 'https://www.toptech.es/unsubscribe?token=a%20b',
      oneClick: 'https://www.toptech.es/api/unsubscribe?token=a%20b',
    });
  });
});

describe('job-search email templates', () => {
  it('renders the localized subject, plan items and deep links', () => {
    const emails = [
      renderWeeklyPlanEmail({
        ...common,
        locale: 'es',
        name: 'Lucía',
        week: 3,
        streak: 2,
        goals: [{ type: 'applications', target: 3 }],
      }),
      renderFollowUpEmail({ ...common, locale: 'en', name: '', company: 'Cabify', role: 'FE', days: 7, jobId: 'j1' }),
      renderInterviewReminderEmail({
        ...common,
        locale: 'fr',
        name: 'Ana',
        company: 'Glovo',
        role: 'FE',
        interviewAt: Date.UTC(2026, 9, 10, 8),
        jobId: 'j1',
      }),
    ];
    expect(emails[0].subject).toBe('Tu plan de la semana 3');
    expect(emails[0].html).toContain('Enviar 3 candidaturas');
    expect(emails[0].html).toContain('/job-search');
    expect(emails[1].html).toContain('/en/applications?job=j1');
    expect(emails[2].html).toContain('/fr/mock-interview?jobId=j1');
  });
});

const PAYLOAD = '<script>x</script> & co';
const ESCAPED = '&lt;script&gt;x&lt;/script&gt; &amp; co';
const LOCALES: EmailLocale[] = ['es', 'en', 'fr', 'it'];

/** Every user-facing renderer, with the payload in each free-text field it interpolates. */
const USER_EMAILS: Record<string, (locale: EmailLocale) => RenderedEmail> = {
  'weekly plan': (locale) =>
    renderWeeklyPlanEmail({
      ...common,
      locale,
      name: PAYLOAD,
      week: 3,
      streak: 2,
      goals: [{ type: 'applications', target: 3 }],
    }),
  'follow-up': (locale) =>
    renderFollowUpEmail({ ...common, locale, name: PAYLOAD, company: PAYLOAD, role: PAYLOAD, days: 7, jobId: 'j1' }),
  'interview reminder': (locale) =>
    renderInterviewReminderEmail({
      ...common,
      locale,
      name: PAYLOAD,
      company: PAYLOAD,
      role: PAYLOAD,
      interviewAt: Date.UTC(2026, 9, 10, 8),
      jobId: 'j1',
    }),
  deadline: (locale) =>
    renderDeadlineEmail({
      ...common,
      locale,
      name: PAYLOAD,
      company: PAYLOAD,
      role: PAYLOAD,
      action: PAYLOAD,
      dueAt: Date.UTC(2026, 9, 10, 8),
      jobId: 'j1',
    }),
  'thank-you': (locale) =>
    renderThankYouEmail({
      ...common,
      locale,
      name: PAYLOAD,
      company: PAYLOAD,
      role: PAYLOAD,
      contactName: PAYLOAD,
      jobId: 'j1',
    }),
};

describe('job-search email escaping', () => {
  it.each(Object.keys(USER_EMAILS).flatMap((renderer) => LOCALES.map((locale) => [renderer, locale] as const)))(
    'the %s email (%s) escapes user fields and links the unsubscribe page',
    (renderer, locale) => {
      const email = USER_EMAILS[renderer](locale);
      expect(email.html).not.toContain('<script>');
      expect(email.html).toContain(ESCAPED);
      expect(email.html).toContain(`href="${UNSUB}"`);
      expect(email.text).toContain(UNSUB);
    },
  );
});

async function setup() {
  const t = makeConvexTest();
  const now = Date.now();
  const ids = await t.run(async (ctx) => {
    const active = await ctx.db.insert('users', { email: 'active@test.com', name: 'Ana López' });
    const optedOut = await ctx.db.insert('users', { email: 'out@test.com' });
    const newsletterOff = await ctx.db.insert('users', { email: 'nl@test.com' });
    await ctx.db.insert('newsletterSubscribers', { email: 'nl@test.com', subscribedAt: 1, status: 'unsubscribed' });
    await ctx.db.insert('jobSearchPreferences', {
      userId: optedOut,
      dismissedActions: [],
      remindersOptOut: true,
      createdAt: 1,
      updatedAt: 1,
    });
    const followUpJobIds: Id<'jobApplications'>[] = [];
    for (const userId of [active, optedOut, newsletterOff]) {
      followUpJobIds.push(
        await ctx.db.insert('jobApplications', {
          userId,
          company: 'Cabify',
          role: 'FE',
          status: 'applied',
          appliedAt: now - 8 * DAY,
          createdAt: now - 9 * DAY,
          updatedAt: now - 8 * DAY,
        }),
      );
      await ctx.db.insert('jobApplications', {
        userId,
        company: 'Glovo',
        role: 'FE',
        status: 'interviewing',
        interviewAt: now + DAY,
        createdAt: now - 3 * DAY,
        updatedAt: now - DAY,
      });
    }
    return { active, optedOut, activeFollowUpJobId: followUpJobIds[0] };
  });
  return { t, now, ...ids };
}

describe('reminder candidates', () => {
  it('nudges follow-ups and interviews only for users who did not opt out anywhere', async () => {
    const { t, now, active } = await setup();
    const follow = await allFollowUpCandidates(t, now);
    expect(follow).toEqual([
      expect.objectContaining({ userId: active, email: 'active@test.com', name: 'Ana', company: 'Cabify', days: 8 }),
    ]);
    const interviews = await t.query(internal.jobSearchReminders.interviewCandidates, { now });
    expect(interviews.map((c) => c.email)).toEqual(['active@test.com']);

    await t.mutation(internal.jobSearchReminders.markFollowUpReminded, { jobId: follow[0].jobId, at: now });
    await t.mutation(internal.jobSearchReminders.markInterviewReminded, {
      jobId: interviews[0].jobId,
      interviewAt: interviews[0].interviewAt,
    });
    expect(await allFollowUpCandidates(t, now)).toEqual([]);
    expect(await t.query(internal.jobSearchReminders.interviewCandidates, { now })).toEqual([]);
  });

  it('sends the weekly plan once a week to users active in the last 30 days', async () => {
    const { t, now, active } = await setup();
    expect((await t.query(internal.jobSearchReminders.weeklyPlanCandidates, { now })).candidates).toEqual([]);
    await t.withIdentity({ subject: active as string }).mutation(api.jobSearch.ackPlanProgress, {});
    const {
      candidates: [candidate],
    } = await t.query(internal.jobSearchReminders.weeklyPlanCandidates, { now });
    expect(candidate).toMatchObject({
      email: 'active@test.com',
      first: true,
      goals: [
        { type: 'applications', target: 3 },
        { type: 'interviewPrep', target: 1 },
      ],
    });
    await t.mutation(internal.jobSearchReminders.markWeeklySent, { userId: active, weekStart: candidate.weekStart });
    expect((await t.query(internal.jobSearchReminders.weeklyPlanCandidates, { now })).candidates).toEqual([]);
  });

  it('walks every page of preferences, not just the first rows', async () => {
    const t = makeConvexTest();
    const now = Date.now();
    await t.run(async (ctx) => {
      for (let i = 0; i < 230; i++) {
        const userId = await ctx.db.insert('users', { email: `u${i}@test.com` });
        // Only the last rows are active: a first-N scan would never reach them.
        await ctx.db.insert('jobSearchPreferences', {
          userId,
          dismissedActions: [],
          lastSeenAt: i >= 225 ? now - DAY : now - 60 * DAY,
          createdAt: 1,
          updatedAt: 1,
        });
      }
    });
    const result = await t.action(internal.sendJobSearchEmails.runWeeklyPlan, { now, dryRun: true });
    expect(result).toMatchObject({ candidates: 5, sent: 0 });
  });

  it('never reads users inactive for 30 days: one page holds every active one', async () => {
    const t = makeConvexTest();
    const now = Date.now();
    await t.run(async (ctx) => {
      for (let i = 0; i < 230; i++) {
        const userId = await ctx.db.insert('users', { email: `u${i}@test.com` });
        await ctx.db.insert('jobSearchPreferences', {
          userId,
          dismissedActions: [],
          lastSeenAt: i >= 225 ? now - DAY : now - 60 * DAY,
          createdAt: 1,
          updatedAt: 1,
        });
      }
    });
    const page = await t.query(internal.jobSearchReminders.weeklyPlanCandidates, { now });
    expect(page.isDone).toBe(true);
    expect(page.candidates).toHaveLength(5);
  });

  it('never nudges a months-old backlog whose follow-up came due long ago', async () => {
    const { t, now, active } = await setup();
    await t.run((ctx) =>
      ctx.db.insert('jobApplications', {
        userId: active,
        company: 'Old',
        role: 'FE',
        status: 'applied',
        appliedAt: now - 90 * DAY,
        createdAt: now - 90 * DAY,
        updatedAt: now - 90 * DAY,
      }),
    );
    const follow = await allFollowUpCandidates(t, now);
    expect(follow.map((c) => c.company)).toEqual(['Cabify']);
  });

  it('finds a due application behind more already-reminded ones than one scan holds', async () => {
    const t = makeConvexTest();
    const now = Date.now();
    await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'many@test.com' });
      // Newer than the due one, so a newest-first scan reads them first.
      for (let i = 0; i < 1005; i++) {
        await ctx.db.insert('jobApplications', {
          userId,
          company: `Reminded ${i}`,
          role: 'FE',
          status: 'applied',
          appliedAt: now - 8 * DAY,
          followUpRemindedAt: now - DAY,
          createdAt: now - 8 * DAY,
          updatedAt: now - 8 * DAY,
        });
      }
      await ctx.db.insert('jobApplications', {
        userId,
        company: 'Due',
        role: 'FE',
        status: 'applied',
        appliedAt: now - 10 * DAY,
        createdAt: now - 10 * DAY,
        updatedAt: now - 10 * DAY,
      });
    });
    const result = await t.action(internal.sendJobSearchEmails.runFollowUps, { now, dryRun: true });
    expect(result).toMatchObject({ candidates: 1, sent: 0 });
  });

  it('skips an application with no sent date: the email says "you applied N days ago"', async () => {
    const t = makeConvexTest();
    const now = Date.now();
    await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'nodate@test.com' });
      // Due by the app's rule (last contact 9 days ago), but appliedAt was never stamped.
      await ctx.db.insert('jobApplications', {
        userId,
        company: 'No date',
        role: 'FE',
        status: 'interviewing',
        statusHistory: [{ status: 'interviewing', at: now - 9 * DAY }],
        createdAt: now - 9 * DAY,
        updatedAt: now - 9 * DAY,
      });
    });
    const result = await t.action(internal.sendJobSearchEmails.runFollowUps, { now, dryRun: true });
    expect(result).toMatchObject({ candidates: 0 });
  });

  it('sends nothing while the flag is off, even in a real run', async () => {
    const { t } = await setup();
    const result = await t.action(internal.sendJobSearchEmails.runFollowUps, {});
    expect(result).toMatchObject({ enabled: false, candidates: 1, sent: 0 });
  });

  it('a reminder unsubscribe link stops reminders and leaves the newsletter alone', async () => {
    const { t, active } = await setup();
    await t.run((ctx) =>
      ctx.db.insert('newsletterSubscribers', { email: 'active@test.com', subscribedAt: 1, status: 'active' }),
    );
    const { token } = await t.mutation(internal.jobSearchReminders.createReminderToken, { email: 'active@test.com' });
    expect(await t.mutation(api.newsletterEditions.validateAndUnsubscribe, { token })).toMatchObject({
      success: true,
      scope: 'jobSearch',
    });
    const prefs = await t.run((ctx) =>
      ctx.db
        .query('jobSearchPreferences')
        .withIndex('by_user', (q) => q.eq('userId', active))
        .first(),
    );
    expect(prefs?.remindersOptOut).toBe(true);
    const subscriber = await t.run((ctx) =>
      ctx.db
        .query('newsletterSubscribers')
        .withIndex('by_email', (q) => q.eq('email', 'active@test.com'))
        .first(),
    );
    expect(subscriber?.status).toBe('active');
    expect(await allFollowUpCandidates(t, Date.now())).toEqual([]);
  });

  it('opts out a legacy mixed-case, plus-addressed account', async () => {
    const t = makeConvexTest();
    const userId = await t.run((ctx) =>
      ctx.db.insert('users', { email: 'Ana+Jobs@Test.com', normalizedEmail: 'ana@test.com' }),
    );
    const { token } = await t.mutation(internal.jobSearchReminders.createReminderToken, { email: 'Ana+Jobs@Test.com' });
    expect(await t.mutation(api.newsletterEditions.validateAndUnsubscribe, { token })).toMatchObject({
      success: true,
    });
    const prefs = await t.run((ctx) =>
      ctx.db
        .query('jobSearchPreferences')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .first(),
    );
    expect(prefs?.remindersOptOut).toBe(true);
  });
});

const APP_URL = 'https://app.toptech.test';

/** setup() plus a second eligible follow-up whose address is not on the allowlist. */
async function setupEnabledFollowUps() {
  const base = await setup();
  await base.t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { email: 'not-allowlisted@test.com' });
    await ctx.db.insert('jobApplications', {
      userId,
      company: 'Placeholder Co',
      role: 'BE',
      status: 'applied',
      appliedAt: base.now - 8 * DAY,
      createdAt: base.now - 9 * DAY,
      updatedAt: base.now - 8 * DAY,
    });
  });
  return base;
}

describe('job-search emails with the flag on', () => {
  beforeEach(() => {
    vi.stubEnv('JOB_SEARCH_EMAILS_ENABLED', 'true');
    vi.stubEnv('JOB_SEARCH_EMAILS_ALLOWLIST', 'active@test.com');
    vi.stubEnv('RESEND_API_KEY', 're_test');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', APP_URL);
    sendMock.mockReset();
    sendMock.mockResolvedValue({ data: { id: 'email_1' }, error: null, headers: {} });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('sends one follow-up to the allowlisted address with one-click unsubscribe, then skips it', async () => {
    const { t, now, activeFollowUpJobId } = await setupEnabledFollowUps();

    const first = await t.action(internal.sendJobSearchEmails.runFollowUps, { now });
    expect(first).toEqual({ enabled: true, dryRun: false, candidates: 2, allowed: 1, sent: 1, failed: 0 });
    expect(sendMock).toHaveBeenCalledTimes(1);
    const [message, options] = sendMock.mock.calls[0];
    expect(message).toMatchObject({
      to: 'active@test.com',
      headers: { 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    });
    expect(options).toEqual({ idempotencyKey: `follow-up:${activeFollowUpJobId}` });
    const token = expectPresent(
      /^<https:\/\/app\.toptech\.test\/api\/unsubscribe\?token=([^>]+)>$/.exec(
        message.headers['List-Unsubscribe'],
      )?.[1],
      'a one-click List-Unsubscribe URL with a token',
    );
    expect(message.html).toContain(`${APP_URL}/unsubscribe?token=${token}`);

    // Marked as reminded: the next run only sees the candidate that was never sent.
    const second = await t.action(internal.sendJobSearchEmails.runFollowUps, { now });
    expect(second).toMatchObject({ candidates: 1, allowed: 0, sent: 0, failed: 0 });
    expect(sendMock).toHaveBeenCalledTimes(1);

    await expect(t.mutation(api.newsletterEditions.validateAndUnsubscribe, { token })).resolves.toEqual({
      success: true,
      email: 'active@test.com',
      scope: 'jobSearch',
    });
  });

  it('counts a provider error as failed, leaves the row unmarked and retries on the next run', async () => {
    const { t, now, activeFollowUpJobId } = await setupEnabledFollowUps();
    sendMock.mockResolvedValueOnce({ data: null, error: { message: 'provider rejected' }, headers: {} });

    const failedRun = await t.action(internal.sendJobSearchEmails.runFollowUps, { now });
    expect(failedRun).toMatchObject({ candidates: 2, allowed: 1, sent: 0, failed: 1 });

    const retry = await t.action(internal.sendJobSearchEmails.runFollowUps, { now });
    expect(retry).toMatchObject({ candidates: 2, allowed: 1, sent: 1, failed: 0 });
    expect(sendMock).toHaveBeenCalledTimes(2);
    expect(sendMock.mock.calls.map(([, options]) => options)).toEqual([
      { idempotencyKey: `follow-up:${activeFollowUpJobId}` },
      { idempotencyKey: `follow-up:${activeFollowUpJobId}` },
    ]);
  });

  it('counts a missing Resend key and an unconfirmed send as failed, logging the code and no address', async () => {
    const { t, now } = await setupEnabledFollowUps();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      vi.stubEnv('RESEND_API_KEY', '');
      const notConfigured = await t.action(internal.sendJobSearchEmails.runFollowUps, { now });
      expect(notConfigured).toMatchObject({ allowed: 1, sent: 0, failed: 1 });
      expect(sendMock).not.toHaveBeenCalled();

      vi.stubEnv('RESEND_API_KEY', 're_test');
      sendMock.mockRejectedValueOnce(new Error('socket hang up for active@test.com'));
      const unconfirmed = await t.action(internal.sendJobSearchEmails.runFollowUps, { now });
      expect(unconfirmed).toMatchObject({ allowed: 1, sent: 0, failed: 1 });

      const logged = errors.mock.calls.map(([line]) => String(line));
      expect(logged).toEqual([
        expect.stringContaining('follow-ups failed (not_configured)'),
        expect.stringContaining('follow-ups unconfirmed (network_error)'),
      ]);
      expect(logged.join('\n')).not.toContain('active@test.com');
    } finally {
      errors.mockRestore();
    }
    // Neither marked the row: the next run sends it.
    await expect(t.action(internal.sendJobSearchEmails.runFollowUps, { now })).resolves.toMatchObject({ sent: 1 });
  });

  it('a dry run with the flag on counts candidates without sending or marking', async () => {
    const { t, now } = await setupEnabledFollowUps();

    const dryRun = await t.action(internal.sendJobSearchEmails.runFollowUps, { now, dryRun: true });
    expect(dryRun).toEqual({ enabled: true, dryRun: true, candidates: 2, allowed: 1, sent: 0, failed: 0 });
    expect(sendMock).not.toHaveBeenCalled();

    await expect(t.action(internal.sendJobSearchEmails.runFollowUps, { now })).resolves.toMatchObject({ sent: 1 });
  });
});

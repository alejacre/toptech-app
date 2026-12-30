// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { makeConvexTest } from '../_convex-test-setup';
import { allFollowUpCandidates } from '../../helpers/follow-up-candidates';
import { reminderRecipient } from '../../../convex/lib/reminderRecipient';
import { renderWeeklyPlanEmail, type EmailLocale } from '../../../convex/lib/jobSearchEmailTemplates';

/**
 * Job-search reminders close the deliverability loop: the send records
 * Resend's id and tags, the webhook joins its events to the account, and a
 * complaint, a permanent bounce or Resend's suppression turns the account's
 * reminders off and keeps the address out of later sends.
 */

const sendMock = vi.hoisted(() => vi.fn());

vi.mock('resend', () => ({
  Resend: class {
    emails = { send: sendMock };
  },
}));

const DAY = 24 * 60 * 60 * 1000;
const RESEND_ID = '4ef9a417-02e9-4d39-ad75-9611e0fcc33c';

type T = ReturnType<typeof makeConvexTest>;

/** One user with one follow-up due. */
async function setup() {
  const t = makeConvexTest();
  const now = Date.now();
  const userId = await t.run(async (ctx) => {
    const id = await ctx.db.insert('users', { email: 'ana@test.com', name: 'Ana López' });
    await ctx.db.insert('jobApplications', {
      userId: id,
      company: 'Cabify',
      role: 'FE',
      status: 'applied',
      appliedAt: now - 8 * DAY,
      createdAt: now - 9 * DAY,
      updatedAt: now - 8 * DAY,
    });
    return id;
  });
  return { t, now, userId };
}

async function prefsOf(t: T, userId: Id<'users'>) {
  return t.run((ctx) =>
    ctx.db
      .query('jobSearchPreferences')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first(),
  );
}

async function tokenRows(t: T) {
  return t.run((ctx) => ctx.db.query('newsletterUnsubscribeTokens').collect());
}

function expectDefined<V>(value: V | undefined): V {
  expect(value).toBeDefined();
  return value as V;
}

let svix = 0;
function event(type: string, extra: Record<string, string | boolean | undefined> = {}) {
  svix += 1;
  return { svixId: `msg_${svix}`, type, ...extra };
}

describe('job-search reminder deliverability', () => {
  beforeEach(() => {
    vi.stubEnv('JOB_SEARCH_EMAILS_ENABLED', 'true');
    vi.stubEnv('RESEND_API_KEY', 're_test');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://app.toptech.test');
    sendMock.mockReset();
    sendMock.mockResolvedValue({ data: { id: RESEND_ID }, error: null, headers: {} });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('sends from an address people can answer, tagged with its stream and token, and records the Resend id', async () => {
    const { t, now, userId } = await setup();
    await expect(t.action(internal.sendJobSearchEmails.runFollowUps, { now })).resolves.toMatchObject({ sent: 1 });

    const [message] = sendMock.mock.calls[0];
    expect(message.from).toBe('TŌPTĒCH <admin@toptech.es>');
    expect(message.from).not.toContain('noreply');
    const [row] = await tokenRows(t);
    expect(row).toMatchObject({ scope: 'jobSearch', userId, resendMessageId: RESEND_ID });
    expect(message.tags).toEqual([
      { name: 'stream', value: 'job_search' },
      { name: 'token_id', value: row._id },
    ]);
  });

  it('a complaint turns the account reminders off with its reason and suppresses the address', async () => {
    const { t, now, userId } = await setup();
    await t.run((ctx) =>
      ctx.db.insert('newsletterSubscribers', { email: 'ana@test.com', subscribedAt: 1, status: 'active' }),
    );
    await t.action(internal.sendJobSearchEmails.runFollowUps, { now });

    await expect(
      t.mutation(internal.resendWebhook.recordEvent, event('email.complained', { messageId: RESEND_ID })),
    ).resolves.toEqual({ status: 'applied' });

    expect(await prefsOf(t, userId)).toMatchObject({
      remindersOptOut: true,
      remindersSuppressedReason: 'complained',
    });
    const subscriber = await t.run((ctx) => ctx.db.query('newsletterSubscribers').first());
    expect(subscriber).toMatchObject({ deliverySuppressedReason: 'complained' });
    const [row] = await tokenRows(t);
    expect(row.complainedAt).toBeDefined();
    expect(await allFollowUpCandidates(t, now)).toEqual([]);
  });

  it('joins an event by its tags when the id was not recorded, and a permanent bounce opts the account out', async () => {
    const { t, now, userId } = await setup();
    const { tokenId } = await t.mutation(internal.jobSearchReminders.createReminderToken, {
      email: 'ana@test.com',
      userId,
    });

    await expect(
      t.mutation(
        internal.resendWebhook.recordEvent,
        event('email.bounced', {
          messageId: RESEND_ID,
          bounceType: 'Permanent',
          streamTag: 'job_search',
          tokenTag: tokenId,
        }),
      ),
    ).resolves.toEqual({ status: 'applied' });

    expect((await t.run((ctx) => ctx.db.get(tokenId)))?.resendMessageId).toBe(RESEND_ID);
    expect(await prefsOf(t, userId)).toMatchObject({ remindersOptOut: true, remindersSuppressedReason: 'bounced' });
    expect(await allFollowUpCandidates(t, now)).toEqual([]);
    // The mark that follows the send keeps the id the webhook already stored.
    const jobId = await t.run(async (ctx) => (await ctx.db.query('jobApplications').first())!._id);
    await t.mutation(internal.jobSearchReminders.markFollowUpReminded, {
      jobId,
      at: now,
      delivery: { tokenId, resendMessageId: 'other' },
    });
    expect((await t.run((ctx) => ctx.db.get(tokenId)))?.resendMessageId).toBe(RESEND_ID);
  });

  it("Resend's suppression opts the account out; a transient bounce, a delivery or an open do not", async () => {
    const { t, now, userId } = await setup();
    await t.action(internal.sendJobSearchEmails.runFollowUps, { now });

    for (const type of ['email.delivered', 'email.opened']) {
      await t.mutation(internal.resendWebhook.recordEvent, event(type, { messageId: RESEND_ID }));
    }
    await t.mutation(
      internal.resendWebhook.recordEvent,
      event('email.bounced', { messageId: RESEND_ID, bounceType: 'Transient' }),
    );
    expect((await prefsOf(t, userId))?.remindersOptOut).toBeUndefined();

    await t.mutation(internal.resendWebhook.recordEvent, event('email.suppressed', { messageId: RESEND_ID }));
    expect(await prefsOf(t, userId)).toMatchObject({ remindersOptOut: true, remindersSuppressedReason: 'suppressed' });
    // Reasons only escalate, as the newsletter's: a stronger event upgrades it and keeps the
    // first time; a weaker one changes nothing.
    const first = (await prefsOf(t, userId))?.remindersSuppressedAt;
    await t.mutation(internal.resendWebhook.recordEvent, event('email.complained', { messageId: RESEND_ID }));
    expect(await prefsOf(t, userId)).toMatchObject({
      remindersSuppressedReason: 'complained',
      remindersSuppressedAt: first,
    });
    await t.mutation(
      internal.resendWebhook.recordEvent,
      event('email.bounced', { messageId: RESEND_ID, bounceType: 'Permanent' }),
    );
    expect(await prefsOf(t, userId)).toMatchObject({
      remindersSuppressedReason: 'complained',
      remindersSuppressedAt: first,
    });
  });

  it('the stream tag never joins a token of another scope', async () => {
    const { t, userId } = await setup();
    const tokenId = await t.run((ctx) =>
      ctx.db.insert('newsletterUnsubscribeTokens', {
        email: 'ana@test.com',
        token: crypto.randomUUID(),
        createdAt: 1,
        used: false,
      }),
    );
    await expect(
      t.mutation(
        internal.resendWebhook.recordEvent,
        event('email.complained', { messageId: RESEND_ID, streamTag: 'job_search', tokenTag: tokenId }),
      ),
    ).resolves.toEqual({ status: 'unmatched' });
    expect(await prefsOf(t, userId)).toBeNull();
  });

  it('skips an address the newsletter side already suppressed', async () => {
    const { t, now } = await setup();
    await t.run((ctx) =>
      ctx.db.insert('newsletterSubscribers', {
        email: 'ana@test.com',
        subscribedAt: 1,
        status: 'active',
        deliverySuppressedAt: now - DAY,
        deliverySuppressedReason: 'bounced',
      }),
    );
    expect(await allFollowUpCandidates(t, now)).toEqual([]);
  });

  it('turning reminders back on never lifts a suppression, a bounce included', async () => {
    const { t, now, userId } = await setup();
    await t.action(internal.sendJobSearchEmails.runFollowUps, { now });
    const user = t.withIdentity({ subject: userId as string });
    await t.mutation(
      internal.resendWebhook.recordEvent,
      event('email.bounced', { messageId: RESEND_ID, bounceType: 'Permanent' }),
    );
    await expect(user.mutation(api.jobSearch.setRemindersOn, { on: true })).resolves.toEqual({
      remindersOn: true,
      addressSuppressed: true,
    });
    expect(await prefsOf(t, userId)).toMatchObject({ remindersOptOut: false, remindersSuppressedReason: 'bounced' });
    expect(await user.query(api.jobSearch.getReminderSettings, {})).toMatchObject({
      remindersOn: true,
      addressSuppressed: true,
      firstPlanPending: false,
    });
    expect(await allFollowUpCandidates(t, now)).toEqual([]);
  });
});

describe('lifting a reminders suppression', () => {
  beforeEach(() => {
    vi.stubEnv('JOB_SEARCH_EMAILS_ENABLED', 'true');
    vi.stubEnv('RESEND_API_KEY', 're_test');
    sendMock.mockReset();
    sendMock.mockResolvedValue({ data: { id: RESEND_ID }, error: null, headers: {} });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('a bounce on the subscriber row keeps reminders out whatever the switch says', async () => {
    const { t, now, userId } = await setup();
    const subscriberId = await t.run((ctx) =>
      ctx.db.insert('newsletterSubscribers', {
        email: 'ana@test.com',
        subscribedAt: 1,
        status: 'active',
        deliverySuppressedAt: now - DAY,
        deliverySuppressedReason: 'bounced',
      }),
    );
    const user = t.withIdentity({ subject: userId as string });
    await user.mutation(api.jobSearch.setRemindersOn, { on: false });
    await expect(user.mutation(api.jobSearch.setRemindersOn, { on: true })).resolves.toEqual({
      remindersOn: true,
      addressSuppressed: true,
    });
    expect((await t.run((ctx) => ctx.db.get(subscriberId)))?.deliverySuppressedReason).toBe('bounced');
    expect(await allFollowUpCandidates(t, now)).toEqual([]);
  });

  it('an admin lifts a complaint for an account with no newsletter row; the user then turns reminders on', async () => {
    const { t, now, userId } = await setup();
    await t.action(internal.sendJobSearchEmails.runFollowUps, { now });
    await t.mutation(internal.resendWebhook.recordEvent, event('email.complained', { messageId: RESEND_ID }));
    const user = t.withIdentity({ subject: userId as string });
    expect(await user.query(api.jobSearch.getReminderSettings, {})).toMatchObject({ addressSuppressed: true });

    const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
    const admin = t.withIdentity({ subject: adminId as string });
    await expect(admin.mutation(api.newsletterCampaign.liftSuppression, { email: 'Ana@Test.com' })).resolves.toEqual({
      success: true,
      lifted: true,
      reminderAccounts: 1,
    });
    // Lifted, but the opt-out stays the user's: still off until they turn it on.
    expect(await user.query(api.jobSearch.getReminderSettings, {})).toMatchObject({
      remindersOn: false,
      addressSuppressed: false,
    });
    await user.mutation(api.jobSearch.setRemindersOn, { on: true });
    expect(await t.run((ctx) => reminderRecipient(ctx, userId))).toMatchObject({ email: 'ana@test.com' });
  });

  it('an admin lift clears only accounts with exactly that address, never a +tag sibling', async () => {
    const { t, now, userId } = await setup();
    await t.action(internal.sendJobSearchEmails.runFollowUps, { now });
    await t.mutation(internal.resendWebhook.recordEvent, event('email.complained', { messageId: RESEND_ID }));
    await t.run((ctx) =>
      ctx.db.insert('newsletterSubscribers', { email: 'ana+jobs@test.com', subscribedAt: 1, status: 'active' }),
    );
    const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
    await t
      .withIdentity({ subject: adminId as string })
      .mutation(api.newsletterCampaign.liftSuppression, { email: 'ana+jobs@test.com' });
    expect(await prefsOf(t, userId)).toMatchObject({ remindersSuppressedReason: 'complained' });
  });

  it('an admin lift reaches the account a reminder went to, even after it changed its email', async () => {
    const { t, now, userId } = await setup();
    await t.action(internal.sendJobSearchEmails.runFollowUps, { now });
    await t.mutation(internal.resendWebhook.recordEvent, event('email.complained', { messageId: RESEND_ID }));
    await t.run((ctx) => ctx.db.patch(userId, { email: 'ana.new@test.com' }));
    const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
    await expect(
      t
        .withIdentity({ subject: adminId as string })
        .mutation(api.newsletterCampaign.liftSuppression, { email: 'ana@test.com' }),
    ).resolves.toEqual({ success: true, lifted: true, reminderAccounts: 1 });
    expect((await prefsOf(t, userId))?.remindersSuppressedAt).toBeUndefined();
  });

  it('a lift of another address never clears a suppression the current address caused', async () => {
    const { t, now, userId } = await setup();
    await t.mutation(internal.jobSearchReminders.createReminderToken, { email: 'ana@test.com', userId });
    await t.run((ctx) => ctx.db.patch(userId, { email: 'ana.new@test.com' }));
    await t.action(internal.sendJobSearchEmails.runFollowUps, { now });
    await t.mutation(
      internal.resendWebhook.recordEvent,
      event('email.bounced', { messageId: RESEND_ID, bounceType: 'Permanent' }),
    );
    expect(await prefsOf(t, userId)).toMatchObject({ remindersSuppressedEmail: 'ana.new@test.com' });
    const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
    await expect(
      t
        .withIdentity({ subject: adminId as string })
        .mutation(api.newsletterCampaign.liftSuppression, { email: 'ana@test.com' }),
    ).rejects.toThrow(/Subscriber not found/);
    expect(await prefsOf(t, userId)).toMatchObject({ remindersSuppressedReason: 'bounced' });
  });

  it('an admin lift of the address the user writes from (their current one) clears it too', async () => {
    const { t, now, userId } = await setup();
    await t.action(internal.sendJobSearchEmails.runFollowUps, { now });
    await t.mutation(
      internal.resendWebhook.recordEvent,
      event('email.bounced', { messageId: RESEND_ID, bounceType: 'Permanent' }),
    );
    await t.run((ctx) => ctx.db.patch(userId, { email: 'ana.new@test.com' }));
    const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
    await expect(
      t
        .withIdentity({ subject: adminId as string })
        .mutation(api.newsletterCampaign.liftSuppression, { email: 'ana.new@test.com' }),
    ).resolves.toMatchObject({ reminderAccounts: 1 });
    expect((await prefsOf(t, userId))?.remindersSuppressedAt).toBeUndefined();
  });

  it('a failure at another address replaces the record: it describes the address reminders go to', async () => {
    const { t, now, userId } = await setup();
    await t.action(internal.sendJobSearchEmails.runFollowUps, { now });
    await t.mutation(internal.resendWebhook.recordEvent, event('email.complained', { messageId: RESEND_ID }));
    await t.run((ctx) => ctx.db.patch(userId, { email: 'ana.new@test.com' }));
    const { tokenId } = await t.mutation(internal.jobSearchReminders.createReminderToken, {
      email: 'ana.new@test.com',
      userId,
    });
    await t.mutation(
      internal.resendWebhook.recordEvent,
      event('email.bounced', {
        messageId: 'second-id',
        bounceType: 'Permanent',
        streamTag: 'job_search',
        tokenTag: tokenId,
      }),
    );
    expect(await prefsOf(t, userId)).toMatchObject({
      remindersSuppressedEmail: 'ana.new@test.com',
      remindersSuppressedReason: 'bounced',
    });
  });

  it('a renewed newsletter opt-in lifts a reminders bounce from before its link, never a complaint', async () => {
    const { t, now, userId } = await setup();
    await t.action(internal.sendJobSearchEmails.runFollowUps, { now });
    await t.mutation(
      internal.resendWebhook.recordEvent,
      event('email.bounced', { messageId: RESEND_ID, bounceType: 'Permanent' }),
    );
    const bouncedAt = expectDefined((await prefsOf(t, userId))?.remindersSuppressedAt);
    const confirm = (createdAt: number) =>
      t.run(async (ctx) => {
        const token = crypto.randomUUID();
        await ctx.db.insert('newsletterConfirmTokens', {
          email: 'ana@test.com',
          token,
          locale: 'es',
          source: 'footer',
          consentVersion: '2026-10-20',
          createdAt,
          expiresAt: Date.now() + DAY,
          used: false,
        });
        return token;
      });

    // A link minted before the bounce proves nothing.
    await t.mutation(api.newsletter.confirmSubscription, { token: await confirm(bouncedAt - 1) });
    expect(await prefsOf(t, userId)).toMatchObject({ remindersSuppressedReason: 'bounced' });
    await t.mutation(api.newsletter.confirmSubscription, { token: await confirm(bouncedAt + 1) });
    expect((await prefsOf(t, userId))?.remindersSuppressedAt).toBeUndefined();

    await t.run(async (ctx) => {
      const prefs = await ctx.db
        .query('jobSearchPreferences')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .first();
      await ctx.db.patch(prefs!._id, { remindersSuppressedAt: bouncedAt, remindersSuppressedReason: 'complained' });
    });
    await t.mutation(api.newsletter.confirmSubscription, { token: await confirm(bouncedAt + 2) });
    expect(await prefsOf(t, userId)).toMatchObject({ remindersSuppressedReason: 'complained' });
  });

  it('an admin lift of an unknown address still says it found nothing', async () => {
    const { t } = await setup();
    const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
    await expect(
      t
        .withIdentity({ subject: adminId as string })
        .mutation(api.newsletterCampaign.liftSuppression, { email: 'nobody@test.com' }),
    ).rejects.toThrow(/Subscriber not found/);
  });
});

describe('the first weekly plan says why it arrives', () => {
  const UNSUB = 'https://www.toptech.es/unsubscribe?token=abc';
  const input = {
    name: 'Ana',
    week: 1,
    goals: [{ type: 'applications' as const, target: 3 }],
    streak: 0,
    appUrl: 'https://www.toptech.es',
    unsubscribeUrl: UNSUB,
  };
  const WHY: Record<EmailLocale, string> = {
    es: 'cada lunes te enviamos tu plan de la semana',
    en: "every Monday we email you the week's plan",
    fr: 'chaque lundi, nous t’envoyons ton plan de la semaine',
    it: 'ogni lunedì ti inviamo il piano della settimana',
  };

  it.each(Object.entries(WHY) as [EmailLocale, string][])(
    '%s: a line at the top with the one-click off, only on the first one',
    (locale, why) => {
      const first = renderWeeklyPlanEmail({ ...input, locale, first: true });
      const whyAt = first.html.indexOf(why.replace("'", '&#39;'));
      expect(whyAt).toBeGreaterThan(-1);
      expect(whyAt).toBeLessThan(first.html.indexOf('Ana'));
      // The unsubscribe link sits right after the line, as well as in the footer.
      expect(first.html.slice(whyAt).indexOf(UNSUB)).toBeLessThan(400);
      expect(first.text.split('\n')[0]).toContain(why);
      expect(first.text.split('\n')[0]).toContain(UNSUB);

      const later = renderWeeklyPlanEmail({ ...input, locale });
      expect(later.html).not.toContain(why.replace("'", '&#39;'));
      expect(later.text).not.toContain(why);
    },
  );
});

describe('the home says the reminders are coming', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('reports the first plan pending only while one will really go out, until one is marked sent', async () => {
    const { t, userId } = await setup();
    const user = t.withIdentity({ subject: userId as string });
    const settings = () => user.query(api.jobSearch.getReminderSettings, {});
    // Sending off (the flag unset): nothing is coming, so nothing is promised.
    expect(await settings()).toEqual({ remindersOn: true, addressSuppressed: false, firstPlanPending: false });

    vi.stubEnv('JOB_SEARCH_EMAILS_ENABLED', 'true');
    vi.stubEnv('JOB_SEARCH_EMAILS_ALLOWLIST', 'someone-else@test.com');
    expect((await settings())?.firstPlanPending).toBe(false);
    vi.stubEnv('JOB_SEARCH_EMAILS_ALLOWLIST', '');
    expect((await settings())?.firstPlanPending).toBe(true);

    await t.run((ctx) =>
      ctx.db.insert('jobSearchPreferences', { userId, dismissedActions: [], createdAt: 1, updatedAt: 1 }),
    );
    await t.mutation(internal.jobSearchReminders.markWeeklySent, { userId, weekStart: 1 });
    expect((await settings())?.firstPlanPending).toBe(false);
  });

  it('says the address is suppressed, and turning reminders on does not hide it', async () => {
    vi.stubEnv('JOB_SEARCH_EMAILS_ENABLED', 'true');
    const { t, now, userId } = await setup();
    await t.run((ctx) =>
      ctx.db.insert('newsletterSubscribers', {
        email: 'ana@test.com',
        subscribedAt: 1,
        status: 'active',
        deliverySuppressedAt: now,
        deliverySuppressedReason: 'complained',
      }),
    );
    const user = t.withIdentity({ subject: userId as string });
    await user.mutation(api.jobSearch.setRemindersOn, { on: true });
    expect(await user.query(api.jobSearch.getReminderSettings, {})).toEqual({
      remindersOn: true,
      addressSuppressed: true,
      firstPlanPending: false,
    });
    expect(await allFollowUpCandidates(t, now)).toEqual([]);
  });

  it("the reminder's one-click link opts out the account it went to, even after an email change", async () => {
    const { t, userId } = await setup();
    const { token } = await t.mutation(internal.jobSearchReminders.createReminderToken, {
      email: 'ana@test.com',
      userId,
    });
    await t.run((ctx) => ctx.db.patch(userId, { email: 'ana.new@test.com' }));
    await t.mutation(api.newsletterEditions.validateAndUnsubscribe, { token });
    expect((await prefsOf(t, userId))?.remindersOptOut).toBe(true);
  });
});

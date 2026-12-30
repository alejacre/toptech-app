// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import { makeConvexTest, TEST_BRIDGE_SECRET as BRIDGE_SECRET, type ConvexTestHarness } from '../_convex-test-setup';
import { CONSENT_VERSION, MARKETING_CONSENT_VERSION } from '../../../src/lib/career-diagnostic/copy';

const sendMock = vi.hoisted(() => vi.fn());

vi.mock('resend', () => ({
  Resend: class {
    emails = { send: sendMock };
  },
}));

const lead = {
  bridgeSecret: BRIDGE_SECRET,
  name: 'Ana',
  email: 'Ana@Example.com',
  formVersion: 'short-v1',
  answers: [
    { questionId: 'breakpoint', optionId: 'noDirection' },
    { questionId: 'timeline', optionId: 'lt3m' },
    { questionId: 'experience', optionId: 'y10plus' },
  ],
  consentVersion: CONSENT_VERSION,
  locale: 'es',
  origin: { utm_source: 'LinkedIn', utm_campaign: 'diag', landingPath: '/diagnostico' },
};

async function seedAdmin(t: ConvexTestHarness) {
  const adminId = await t.run((ctx) => ctx.db.insert('users', { email: 'admin@example.com', isAdmin: true }));
  return t.withIdentity({ subject: adminId as string });
}

const scheduledNames = async (t: ConvexTestHarness) =>
  (await t.run((ctx) => ctx.db.system.query('_scheduled_functions').collect())).map((f) => f.name);
const runScheduled = async (t: ConvexTestHarness) => {
  vi.runAllTimers();
  await t.finishInProgressScheduledFunctions();
};

describe('careerDiagnosticLeads', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    vi.useRealTimers();
  });

  it('submit is bridge-gated and validates email, LinkedIn, consent version and answers', async () => {
    const t = makeConvexTest();
    const { bridgeSecret: _secret, ...anonymous } = lead;
    await expect(t.mutation(api.careerDiagnosticLeads.submit, anonymous)).rejects.toThrow(/Unauthorized/);
    await expect(t.mutation(api.careerDiagnosticLeads.submit, { ...lead, email: 'nope' })).rejects.toThrow(
      /EMAIL_REJECTED/,
    );
    await expect(
      t.mutation(api.careerDiagnosticLeads.submit, { ...lead, linkedinUrl: 'https://evil.io/in/ana' }),
    ).rejects.toThrow(/INVALID_LINKEDIN_URL/);
    await expect(t.mutation(api.careerDiagnosticLeads.submit, { ...lead, consentVersion: 'v0' })).rejects.toThrow(
      /CONSENT_VERSION_MISMATCH/,
    );
    await expect(
      t.mutation(api.careerDiagnosticLeads.submit, { ...lead, answers: lead.answers.slice(1) }),
    ).rejects.toThrow(/INVALID_ANSWERS/);
    await expect(t.mutation(api.careerDiagnosticLeads.submit, { ...lead, name: 'x'.repeat(101) })).rejects.toThrow(
      /FIELD_TOO_LONG/,
    );
  });

  describe('report email', () => {
    const reportEmails = async (t: ConvexTestHarness) =>
      (await scheduledNames(t)).filter((name) => name === 'careerDiagnosticEmails:sendReport');
    /** Report emails handed to Resend for an address, accepted or not. */
    const sendAttempts = (email: string) => sendMock.mock.calls.filter(([message]) => message.to === email).length;
    /** What `emails.send` resolves to when Resend reports an error (the SDK's `ErrorResponse`). */
    const resendError = (name: string, statusCode: number | null, message = 'placeholder error') => ({
      data: null,
      error: { name, statusCode, message },
      headers: null,
    });

    beforeEach(() => {
      vi.stubEnv('CAREER_DIAGNOSTIC_EMAILS_ENABLED', 'true');
      vi.stubEnv('RESEND_API_KEY', 're_test_placeholder');
      sendMock.mockResolvedValue({ data: { id: 'email_placeholder' }, error: null, headers: {} });
    });
    afterEach(() => {
      vi.unstubAllEnvs();
      sendMock.mockReset();
    });

    it('schedules at most one report email per address per day, even before the first one is delivered', async () => {
      const t = makeConvexTest();
      // Back-to-back submits: no scheduled function runs in between, so the first
      // report is still queued, not sent.
      await t.mutation(api.careerDiagnosticLeads.submit, lead);
      await t.mutation(api.careerDiagnosticLeads.submit, lead);
      expect(await reportEmails(t)).toHaveLength(1);
      // Deliver it now, so no send is still in flight when the clock jumps a day.
      await runScheduled(t);

      vi.advanceTimersByTime(23 * 60 * 60 * 1000);
      await t.mutation(api.careerDiagnosticLeads.submit, lead);
      expect(await reportEmails(t)).toHaveLength(1);

      vi.advanceTimersByTime(60 * 60 * 1000 + 1);
      await t.mutation(api.careerDiagnosticLeads.submit, lead);
      expect(await reportEmails(t)).toHaveLength(2);
    });

    it.each([
      ['Resend accepted it', () => {}],
      [
        'the request failed or timed out before Resend answered',
        () =>
          sendMock.mockResolvedValueOnce(
            resendError('application_error', null, 'Unable to fetch data. The request could not be resolved.'),
          ),
      ],
      [
        'Resend answered with a server error',
        () => sendMock.mockResolvedValueOnce(resendError('internal_server_error', 500)),
      ],
      [
        'a request with the same idempotency key was still in flight',
        () => sendMock.mockResolvedValueOnce(resendError('concurrent_idempotent_requests', 409)),
      ],
      ['the client threw', () => sendMock.mockRejectedValueOnce(new Error('socket hang up'))],
    ])('keeps the slot when the report went out or may have (%s)', async (_, settleSend) => {
      const t = makeConvexTest();
      await t.mutation(api.careerDiagnosticLeads.submit, lead);
      settleSend();
      await runScheduled(t);
      expect(sendAttempts('ana@example.com')).toBe(1);

      await t.mutation(api.careerDiagnosticLeads.submit, lead);
      await runScheduled(t);
      expect(sendAttempts('ana@example.com')).toBe(1);
    });

    it('queues nothing and claims no slot while report emails are off', async () => {
      const t = makeConvexTest();
      vi.stubEnv('CAREER_DIAGNOSTIC_EMAILS_ENABLED', '');
      await t.mutation(api.careerDiagnosticLeads.submit, lead);
      expect(await reportEmails(t)).toHaveLength(0);

      vi.stubEnv('CAREER_DIAGNOSTIC_EMAILS_ENABLED', 'true');
      await t.mutation(api.careerDiagnosticLeads.submit, lead);
      await runScheduled(t);
      expect(sendAttempts('ana@example.com')).toBe(1);
    });

    it.each([
      ['Resend rejects it', () => sendMock.mockResolvedValueOnce(resendError('validation_error', 422, 'rejected'))],
      ['Resend rate-limits it', () => sendMock.mockResolvedValueOnce(resendError('rate_limit_exceeded', 429))],
      ['RESEND_API_KEY is missing', () => vi.stubEnv('RESEND_API_KEY', '')],
      [
        'the address left the allowlist before it ran',
        () => vi.stubEnv('CAREER_DIAGNOSTIC_EMAILS_ALLOWLIST', 'qa@example.com'),
      ],
    ])('frees the slot when the queued report is not delivered (%s), so a resubmit gets it', async (_, breakSend) => {
      const t = makeConvexTest();
      await t.mutation(api.careerDiagnosticLeads.submit, lead);
      breakSend();
      await runScheduled(t);
      // Resend may have seen the first one (and rejected it); the resubmit must add one more.
      const attempts = sendAttempts('ana@example.com');

      vi.stubEnv('RESEND_API_KEY', 're_test_placeholder');
      vi.stubEnv('CAREER_DIAGNOSTIC_EMAILS_ALLOWLIST', '');
      await t.mutation(api.careerDiagnosticLeads.submit, lead);
      await runScheduled(t);
      expect(sendAttempts('ana@example.com')).toBe(attempts + 1);
    });

    it('returns its status when the lead is erased while the report is being sent', async () => {
      const t = makeConvexTest();
      await t.mutation(api.careerDiagnosticLeads.submit, lead);
      const [{ _id: leadId }] = await t.run((ctx) => ctx.db.query('careerDiagnosticLeads').collect());
      const admin = await seedAdmin(t);
      sendMock.mockImplementationOnce(async () => {
        await admin.mutation(api.careerDiagnosticLeads.deleteByEmail, { email: 'ana@example.com' });
        return resendError('validation_error', 422);
      });

      await expect(t.action(internal.careerDiagnosticEmails.sendReport, { leadId })).resolves.toEqual({
        status: 'failed',
      });
    });
  });

  it('stores the server-computed result, consent and origin, and keeps every resubmission', async () => {
    const t = makeConvexTest();
    const result = await t.mutation(api.careerDiagnosticLeads.submit, {
      ...lead,
      linkedinUrl: 'linkedin.com/in/ana',
    });
    expect(result).toEqual({ segment: 'C', score: 9, maxScore: 9, classification: 'hot' });
    await t.mutation(api.careerDiagnosticLeads.submit, lead);

    const rows = await t.run((ctx) => ctx.db.query('careerDiagnosticLeads').collect());
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      name: 'Ana',
      email: 'ana@example.com',
      linkedinUrl: 'https://linkedin.com/in/ana',
      segment: 'C',
      score: 9,
      maxScore: 9,
      classification: 'hot',
      nextStep: 'salaryRadar',
      formVersion: 'short-v1',
      consentVersion: CONSENT_VERSION,
      origin: { utm_source: 'linkedin', utm_campaign: 'diag', landingPath: '/diagnostico' },
      status: 'new',
    });
    expect(rows[0].consentAt).toBe(rows[0].createdAt);
    expect(rows[0]).not.toHaveProperty('marketingOptIn');
    expect(rows[0]).not.toHaveProperty('marketingConsentVersion');
  });

  it('stores the marketing opt-in and its version only when the lead ticked it', async () => {
    const t = makeConvexTest();
    await t.mutation(api.careerDiagnosticLeads.submit, { ...lead, marketingOptIn: true });
    await t.mutation(api.careerDiagnosticLeads.submit, { ...lead, email: 'luis@example.com', marketingOptIn: false });

    const rows = await t.run((ctx) => ctx.db.query('careerDiagnosticLeads').collect());
    expect(rows[0]).toMatchObject({ marketingOptIn: true, marketingConsentVersion: MARKETING_CONSENT_VERSION });
    expect(rows[1]).not.toHaveProperty('marketingOptIn');
    expect(rows[1]).not.toHaveProperty('marketingConsentVersion');
  });

  describe('newsletter opt-in', () => {
    const subscriberOf = (t: ConvexTestHarness, email: string) =>
      t.run((ctx) =>
        ctx.db
          .query('newsletterSubscribers')
          .withIndex('by_email', (q) => q.eq('email', email))
          .first(),
      );

    it('an opted-in lead becomes a pending diagnostic subscriber and gets the confirmation email', async () => {
      const t = makeConvexTest();
      await t.mutation(api.careerDiagnosticLeads.submit, { ...lead, marketingOptIn: true });
      expect(await subscriberOf(t, 'ana@example.com')).toBeNull();
      await runScheduled(t);

      expect(await subscriberOf(t, 'ana@example.com')).toMatchObject({
        status: 'pending',
        source: 'diagnostic',
        consentVersion: MARKETING_CONSENT_VERSION,
        locale: 'es',
      });
      const token = await t.run((ctx) => ctx.db.query('newsletterConfirmTokens').first());
      expect(token).toMatchObject({ email: 'ana@example.com', source: 'diagnostic', used: false });
      expect(await scheduledNames(t)).toContain('newsletterConfirmation:sendConfirmation');

      await t.mutation(api.newsletter.confirmSubscription, { token: token!.token });
      expect(await subscriberOf(t, 'ana@example.com')).toMatchObject({
        status: 'active',
        source: 'diagnostic',
        consentVersion: MARKETING_CONSENT_VERSION,
      });
    });

    it('a lead without the opt-in never touches the newsletter', async () => {
      const t = makeConvexTest();
      await t.mutation(api.careerDiagnosticLeads.submit, lead);
      await t.mutation(api.careerDiagnosticLeads.submit, { ...lead, email: 'luis@example.com', marketingOptIn: false });
      await runScheduled(t);

      expect(await t.run((ctx) => ctx.db.query('newsletterSubscribers').collect())).toEqual([]);
      expect(await t.run((ctx) => ctx.db.query('newsletterConfirmTokens').collect())).toEqual([]);
      expect(await scheduledNames(t)).not.toContain('newsletter:subscribeFromDiagnostic');
    });

    it('leaves an existing active subscriber and its consent as they were, adding only the segment', async () => {
      const t = makeConvexTest();
      const before = await t.run(async (ctx) => {
        const id = await ctx.db.insert('newsletterSubscribers', {
          email: 'ana@example.com',
          subscribedAt: 1,
          status: 'active',
          confirmedAt: 2,
          locale: 'en',
          source: 'footer',
          consentVersion: '2026-10-20',
        });
        return ctx.db.get(id);
      });
      await t.mutation(api.careerDiagnosticLeads.submit, { ...lead, marketingOptIn: true });
      await runScheduled(t);

      expect(await subscriberOf(t, 'ana@example.com')).toEqual({ ...before, diagnosticSegment: 'C' });
      expect(await t.run((ctx) => ctx.db.query('newsletterConfirmTokens').collect())).toEqual([]);
    });
  });

  it('lists only for admins: latest row per email, submission count, filters and paid flag', async () => {
    const t = makeConvexTest();
    await t.mutation(api.careerDiagnosticLeads.submit, lead);
    vi.advanceTimersByTime(1000);
    await t.mutation(api.careerDiagnosticLeads.submit, {
      ...lead,
      answers: [
        { questionId: 'breakpoint', optionId: 'notCalled' },
        { questionId: 'timeline', optionId: 'noDate' },
        { questionId: 'experience', optionId: 'y0to2' },
      ],
    });
    await t.mutation(api.careerDiagnosticLeads.submit, {
      ...lead,
      email: 'luis@example.com',
      origin: { utm_source: 'youtube' },
    });
    await t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'ana@example.com' });
      await ctx.db.insert('billingSubscriptions', {
        userId,
        planCode: 'pro_3m_150',
        status: 'active',
        expiresAt: Date.now() + 86_400_000,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    });

    await expect(t.query(api.careerDiagnosticLeads.list, {})).rejects.toThrow();
    const admin = await seedAdmin(t);

    const all = (await admin.query(api.careerDiagnosticLeads.list, {})).leads;
    expect(all.map((row) => [row.email, row.segment, row.submissions, row.paid])).toEqual([
      ['luis@example.com', 'C', 1, false],
      ['ana@example.com', 'A', 2, true],
    ]);
    expect((await admin.query(api.careerDiagnosticLeads.list, { segment: 'A' })).leads.map((r) => r.email)).toEqual([
      'ana@example.com',
    ]);
    expect(
      (await admin.query(api.careerDiagnosticLeads.list, { classification: 'hot' })).leads.map((r) => r.email),
    ).toEqual(['luis@example.com']);
    expect(
      (await admin.query(api.careerDiagnosticLeads.list, { source: 'youtube' })).leads.map((r) => r.email),
    ).toEqual(['luis@example.com']);
  });

  it('searches name, email, origin, segment and form server-side and counts each temperature', async () => {
    const t = makeConvexTest();
    // Ana: segment C, hot, LinkedIn / diag.
    await t.mutation(api.careerDiagnosticLeads.submit, lead);
    // Luis: segment A, cold, youtube / otoño.
    await t.mutation(api.careerDiagnosticLeads.submit, {
      ...lead,
      name: 'Luis Gómez',
      email: 'luis@example.com',
      origin: { utm_source: 'youtube', utm_campaign: 'otono' },
      answers: [
        { questionId: 'breakpoint', optionId: 'notCalled' },
        { questionId: 'timeline', optionId: 'noDate' },
        { questionId: 'experience', optionId: 'y0to2' },
      ],
    });
    const admin = await seedAdmin(t);
    const emails = async (args: { search?: string; classification?: 'hot' | 'warm' | 'cold' }) =>
      (await admin.query(api.careerDiagnosticLeads.list, args)).leads.map((row) => row.email);

    expect(await emails({ search: 'GÓMEZ' })).toEqual(['luis@example.com']);
    expect(await emails({ search: 'ana@example' })).toEqual(['ana@example.com']);
    expect(await emails({ search: 'youtube' })).toEqual(['luis@example.com']);
    expect(await emails({ search: 'otono' })).toEqual(['luis@example.com']);
    // Segment by code or by its name, accents optional; form by kind, version or label.
    expect(await emails({ search: 'invisible' })).toEqual(['luis@example.com']);
    expect(await emails({ search: 'sin direccion' })).toEqual(['ana@example.com']);
    expect(await emails({ search: 'corto' })).toEqual(['luis@example.com', 'ana@example.com']);
    expect(await emails({ search: 'short-v1' })).toEqual(['luis@example.com', 'ana@example.com']);
    // Every admin language: segment and form names in es, en, fr and it.
    expect(await emails({ search: 'no direction' })).toEqual(['ana@example.com']);
    expect(await emails({ search: 'sans direction' })).toEqual(['ana@example.com']);
    expect(await emails({ search: 'invisibile' })).toEqual(['luis@example.com']);
    expect(await emails({ search: 'breve' })).toEqual(['luis@example.com', 'ana@example.com']);
    expect(await emails({ search: 'court' })).toEqual(['luis@example.com', 'ana@example.com']);
    expect(await emails({ search: '   ' })).toEqual(['luis@example.com', 'ana@example.com']);

    // Counts follow the search but ignore the temperature, so every chip shows what it would list.
    const hot = await admin.query(api.careerDiagnosticLeads.list, { classification: 'hot' });
    expect(hot.leads.map((row) => row.email)).toEqual(['ana@example.com']);
    expect(hot.counts).toEqual({ all: 2, hot: 1, warm: 0, cold: 1 });
    expect(hot.total).toBe(2);
    const searched = await admin.query(api.careerDiagnosticLeads.list, { search: 'luis', classification: 'hot' });
    expect(searched.leads).toEqual([]);
    expect(searched.counts).toEqual({ all: 1, hot: 0, warm: 0, cold: 1 });
    expect(searched.total).toBe(2);
  });

  it('finds a lead without source as direct in any admin language', async () => {
    const t = makeConvexTest();
    await t.mutation(api.careerDiagnosticLeads.submit, { ...lead, origin: {} });
    // Segment A, so no segment name ("No direction") contains the word.
    await t.mutation(api.careerDiagnosticLeads.submit, {
      ...lead,
      email: 'luis@example.com',
      answers: [
        { questionId: 'breakpoint', optionId: 'notCalled' },
        { questionId: 'timeline', optionId: 'noDate' },
        { questionId: 'experience', optionId: 'y0to2' },
      ],
    });
    const admin = await seedAdmin(t);
    for (const search of ['direct', 'directo', 'diretto']) {
      expect((await admin.query(api.careerDiagnosticLeads.list, { search })).leads.map((row) => row.email)).toEqual([
        'ana@example.com',
      ]);
    }
  });

  it('finds a referral lead by its referring network, not as direct', async () => {
    const t = makeConvexTest();
    const segmentA = [
      { questionId: 'breakpoint', optionId: 'notCalled' },
      { questionId: 'timeline', optionId: 'noDate' },
      { questionId: 'experience', optionId: 'y0to2' },
    ];
    await t.mutation(api.careerDiagnosticLeads.submit, { ...lead, origin: { referrer: 'lnkd.in' }, answers: segmentA });
    await t.mutation(api.careerDiagnosticLeads.submit, {
      ...lead,
      email: 'luis@example.com',
      origin: { utm_source: 'youtube' },
      answers: segmentA,
    });
    const admin = await seedAdmin(t);
    const emails = async (search: string) =>
      (await admin.query(api.careerDiagnosticLeads.list, { search })).leads.map((row) => row.email);

    expect(await emails('linkedin.com')).toEqual(['ana@example.com']);
    expect(await emails('directo')).toEqual([]);
    // The words the lead sheet shows before the host, in every admin language.
    for (const words of ['web de origen', 'referring site', "site d'origine", 'sito di provenienza']) {
      expect(await emails(words)).toEqual(['ana@example.com']);
    }
  });

  it('filters by source as the admin sees it: utm_source, referring network or direct', async () => {
    const t = makeConvexTest();
    await t.mutation(api.careerDiagnosticLeads.submit, { ...lead, origin: { referrer: 'www.linkedin.com' } });
    await t.mutation(api.careerDiagnosticLeads.submit, {
      ...lead,
      email: 'luis@example.com',
      origin: { utm_source: 'YouTube' },
    });
    await t.mutation(api.careerDiagnosticLeads.submit, { ...lead, email: 'eva@example.com', origin: {} });
    const admin = await seedAdmin(t);
    const emails = async (source: string) =>
      (await admin.query(api.careerDiagnosticLeads.list, { source })).leads.map((row) => row.email);

    expect(await emails('YouTube')).toEqual(['luis@example.com']);
    for (const source of [
      'linkedin.com',
      'LinkedIn.com',
      'www.linkedin.com',
      'lnkd.in',
      '(referral: linkedin.com)',
      '(referral: www.linkedin.com)',
      '(referral: lnkd.in)',
    ]) {
      expect(await emails(source)).toEqual(['ana@example.com']);
    }
    expect(await emails('(direct)')).toEqual(['eva@example.com']);
    expect(await emails('linkedin')).toEqual([]);
  });

  it('keeps the search names in step with the admin copy of every locale', async () => {
    const { DIAGNOSTIC_SEARCH_NAMES } = await import('../../../convex/lib/diagnosticLeadSearch');
    for (const locale of ['es', 'en', 'fr', 'it'] as const) {
      const messages = (await import(`../../../messages/${locale}.json`)).default.admin.diagnosticLeads;
      for (const [segment, name] of Object.entries(messages.segments)) {
        expect(DIAGNOSTIC_SEARCH_NAMES.segments[segment as 'A']).toContain(name);
      }
      expect(DIAGNOSTIC_SEARCH_NAMES.forms.short).toContain(messages.forms.short);
      expect(DIAGNOSTIC_SEARCH_NAMES.forms.long).toContain(messages.forms.long);
      expect(DIAGNOSTIC_SEARCH_NAMES.direct).toContain(messages.direct);
      expect(DIAGNOSTIC_SEARCH_NAMES.referral).toContain(messages.funnel.referral.replace(/\s*:\s*\{host\}$/, ''));
    }
  });

  it('finds and counts leads older than the 200 rows it returns', async () => {
    const t = makeConvexTest();
    await t.mutation(api.careerDiagnosticLeads.submit, { ...lead, name: 'Antigua', email: 'old@example.com' });
    await t.run(async (ctx) => {
      const [first] = await ctx.db.query('careerDiagnosticLeads').collect();
      const { _id: _ignored, _creationTime: _time, ...base } = first;
      for (let i = 0; i < 250; i++) {
        await ctx.db.insert('careerDiagnosticLeads', {
          ...base,
          name: `Lead ${i}`,
          email: `lead${i}@example.com`,
          classification: 'cold',
          createdAt: base.createdAt + 1000 + i,
        });
      }
    });
    const admin = await seedAdmin(t);

    const all = await admin.query(api.careerDiagnosticLeads.list, {});
    expect(all.leads).toHaveLength(200);
    expect(all.counts).toEqual({ all: 251, hot: 1, warm: 0, cold: 250 });
    expect(all.leads.some((row) => row.email === 'old@example.com')).toBe(false);
    expect(
      (await admin.query(api.careerDiagnosticLeads.list, { classification: 'hot' })).leads.map((r) => r.email),
    ).toEqual(['old@example.com']);
    expect(
      (await admin.query(api.careerDiagnosticLeads.list, { search: 'antigua' })).leads.map((r) => r.email),
    ).toEqual(['old@example.com']);
  });

  it('filters the admin list by marketing opt-in on the latest submission', async () => {
    const t = makeConvexTest();
    await t.mutation(api.careerDiagnosticLeads.submit, { ...lead, marketingOptIn: true });
    vi.advanceTimersByTime(1000);
    await t.mutation(api.careerDiagnosticLeads.submit, { ...lead, email: 'luis@example.com' });
    const admin = await seedAdmin(t);

    const optedIn = (await admin.query(api.careerDiagnosticLeads.list, { marketingOptIn: true })).leads;
    expect(optedIn.map((r) => [r.email, r.marketingOptIn])).toEqual([['ana@example.com', true]]);
    const optedOut = (await admin.query(api.careerDiagnosticLeads.list, { marketingOptIn: false })).leads;
    expect(optedOut.map((r) => r.email)).toEqual(['luis@example.com']);
  });

  describe('long form', () => {
    const searching = [
      ['area', 'product'],
      ['experience', 'y6to9'],
      ['motivation', 'earnMore'],
      ['motivation', 'remote'],
      ['stage', 'active'],
      ['applications', 'a31to60'],
      ['interviews', 'i0'],
      ['channel', 'portals'],
      ['breakpoint', 'notCalled'],
      ['brakes', 'englishInterviews'],
      ['timeline', 'lt3m'],
      ['ai', 'empowered'],
      ['currentSalary', 's25to40'],
      ['targetSalary', 's40to60'],
      ['budget', 'b1500to3000'],
    ].map(([questionId, optionId]) => ({ questionId, optionId }));
    const longLead = { ...lead, formVersion: 'long-v1', answers: searching };

    it('recomputes segment, score, second brake and gap on the server and stores the free text', async () => {
      const t = makeConvexTest();
      const result = await t.mutation(api.careerDiagnosticLeads.submit, {
        ...longLead,
        freeText: '  Envío CVs y nadie contesta  ',
      });
      // <3 months (3) + 6-9 years (3) + B (3) + 40-60k (2) + 1.500-3.000 € (3) = 14
      expect(result).toMatchObject({
        segment: 'B',
        score: 14,
        maxScore: 15,
        classification: 'hot',
        secondBrake: 'money',
        salaryGap: 17_500,
      });
      const [row] = await t.run((ctx) => ctx.db.query('careerDiagnosticLeads').collect());
      expect(row).toMatchObject({
        formVersion: 'long-v1',
        segment: 'B',
        nextStep: 'resources',
        secondBrake: 'money',
        salaryGap: 17_500,
        freeText: 'Envío CVs y nadie contesta',
      });
      expect(row.answers.filter((answer) => answer.questionId === 'motivation')).toHaveLength(2);
    });

    it('enforces the skip logic: no search answers before launching, all of them after', async () => {
      const t = makeConvexTest();
      const notStarted = longLead.answers.map((answer) =>
        answer.questionId === 'stage' ? { ...answer, optionId: 'notStarted' } : answer,
      );
      await expect(t.mutation(api.careerDiagnosticLeads.submit, { ...longLead, answers: notStarted })).rejects.toThrow(
        /INVALID_ANSWERS/,
      );
      const searchFree = notStarted.filter(
        (answer) => !['applications', 'interviews', 'channel', 'breakpoint'].includes(answer.questionId),
      );
      expect(await t.mutation(api.careerDiagnosticLeads.submit, { ...longLead, answers: searchFree })).toMatchObject({
        segment: 'E',
      });
      await expect(
        t.mutation(api.careerDiagnosticLeads.submit, {
          ...longLead,
          answers: longLead.answers.filter((answer) => answer.questionId !== 'breakpoint'),
        }),
      ).rejects.toThrow(/INVALID_ANSWERS/);
    });

    it('caps the free text at 280 characters and keeps it to the long form', async () => {
      const t = makeConvexTest();
      await expect(
        t.mutation(api.careerDiagnosticLeads.submit, { ...longLead, freeText: 'x'.repeat(281) }),
      ).rejects.toThrow(/FIELD_TOO_LONG/);
      await expect(t.mutation(api.careerDiagnosticLeads.submit, { ...lead, freeText: 'hola' })).rejects.toThrow(
        /INVALID_ANSWERS/,
      );
      await t.mutation(api.careerDiagnosticLeads.submit, { ...longLead, freeText: `  ${'x'.repeat(280)}  ` });
      await t.mutation(api.careerDiagnosticLeads.submit, { ...longLead, freeText: '   ' });
      const rows = await t.run((ctx) => ctx.db.query('careerDiagnosticLeads').collect());
      expect(rows.map((row) => row.freeText?.length)).toEqual([280, undefined]);
    });

    it('never returns a call page: coaching ended, even with the old setting still stored', async () => {
      const t = makeConvexTest();
      await t.run((ctx) =>
        ctx.db.insert('settings', { key: 'diagnostic.callUrl', value: 'https://cal.com/laura/30', updatedAt: 0 }),
      );
      const result = await t.mutation(api.careerDiagnosticLeads.submit, longLead);
      expect(result).not.toHaveProperty('callUrl');
      expect(result.segment).toBeDefined();
    });

    it('filters the admin list by form', async () => {
      const t = makeConvexTest();
      await t.mutation(api.careerDiagnosticLeads.submit, lead);
      await t.mutation(api.careerDiagnosticLeads.submit, { ...longLead, email: 'luis@example.com' });
      const admin = await seedAdmin(t);
      const long = (await admin.query(api.careerDiagnosticLeads.list, { formVersion: 'long-v1' })).leads;
      expect(long.map((row) => [row.email, row.secondBrake])).toEqual([['luis@example.com', 'money']]);
      expect(
        (await admin.query(api.careerDiagnosticLeads.list, { formVersion: 'short-v1' })).leads.map((row) => row.email),
      ).toEqual(['ana@example.com']);
    });

    it('accepts the v2 wording and groups both versions under the same form', async () => {
      const t = makeConvexTest();
      await t.mutation(api.careerDiagnosticLeads.submit, lead);
      const v2 = await t.mutation(api.careerDiagnosticLeads.submit, {
        ...lead,
        email: 'eva@example.com',
        formVersion: 'short-v2',
      });
      expect(v2.segment).toBe('C');
      await t.mutation(api.careerDiagnosticLeads.submit, {
        ...longLead,
        email: 'luis@example.com',
        formVersion: 'long-v2',
      });
      const admin = await seedAdmin(t);
      const short = (await admin.query(api.careerDiagnosticLeads.list, { form: 'short' })).leads;
      expect(short.map((row) => [row.email, row.formVersion])).toEqual([
        ['eva@example.com', 'short-v2'],
        ['ana@example.com', 'short-v1'],
      ]);
      expect(
        (await admin.query(api.careerDiagnosticLeads.list, { form: 'long' })).leads.map((row) => row.email),
      ).toEqual(['luis@example.com']);
      await expect(
        t.mutation(api.careerDiagnosticLeads.submit, { ...lead, email: 'x@example.com', formVersion: 'short-v3' }),
      ).rejects.toThrow();
    });
  });

  it('lets only admins change status and notes, with bounded notes', async () => {
    const t = makeConvexTest();
    await t.mutation(api.careerDiagnosticLeads.submit, lead);
    const [row] = await t.run((ctx) => ctx.db.query('careerDiagnosticLeads').collect());

    await expect(t.mutation(api.careerDiagnosticLeads.update, { id: row._id, status: 'won' })).rejects.toThrow();
    const admin = await seedAdmin(t);
    await admin.mutation(api.careerDiagnosticLeads.update, {
      id: row._id,
      status: 'contacted',
      adminNotes: ' llamar ',
    });
    await expect(
      admin.mutation(api.careerDiagnosticLeads.update, { id: row._id, adminNotes: 'x'.repeat(2001) }),
    ).rejects.toThrow(/FIELD_TOO_LONG/);

    expect(await t.run((ctx) => ctx.db.get(row._id))).toMatchObject({ status: 'contacted', adminNotes: 'llamar' });
  });
  it('erases every row for an email (admin only, normalized) and leaves other emails', async () => {
    const t = makeConvexTest();
    await t.mutation(api.careerDiagnosticLeads.submit, lead);
    await t.mutation(api.careerDiagnosticLeads.submit, lead);
    await t.mutation(api.careerDiagnosticLeads.submit, { ...lead, email: 'luis@example.com' });

    await expect(t.mutation(api.careerDiagnosticLeads.deleteByEmail, { email: 'ana@example.com' })).rejects.toThrow();
    const admin = await seedAdmin(t);
    await expect(admin.mutation(api.careerDiagnosticLeads.deleteByEmail, { email: '  ' })).rejects.toThrow(
      /MISSING_FIELD/,
    );

    expect(await admin.mutation(api.careerDiagnosticLeads.deleteByEmail, { email: ' ANA@example.com ' })).toBe(2);
    const rows = await t.run((ctx) => ctx.db.query('careerDiagnosticLeads').collect());
    expect(rows.map((row) => row.email)).toEqual(['luis@example.com']);
    expect(await admin.mutation(api.careerDiagnosticLeads.deleteByEmail, { email: 'ana@example.com' })).toBe(0);
  });
});

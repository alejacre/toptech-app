// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { sendEmail as sendHttp } from '../../../convex/lib/email/delivery';
import { emailButton, emailDocument, emailParagraph } from '../../../convex/lib/email/document';
import { appUrl, isProductionDeployment, unsubscribeLinks } from '../../../convex/lib/email/env';
import { sendEmail } from '../../../convex/lib/email/resend';
import {
  EMAIL_MAX_ATTEMPTS,
  EMAIL_RETRY_DELAYS_MS,
  outcomeOf,
  resolveAttempt,
  runTransactionalSend,
} from '../../../convex/lib/email/transactional';
import { makeConvexTest, type ConvexTestHarness } from '../_convex-test-setup';

const sendMock = vi.hoisted(() => vi.fn());
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: sendMock };
  },
}));

const message = { from: 'a@toptech.es', to: 'buyer@example.com', subject: 'Hi', html: '<p>Hi</p>' };

describe('sendEmail (Resend HTTP API)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => vi.stubGlobal('fetch', fetchMock));
  afterEach(() => {
    fetchMock.mockReset();
    vi.unstubAllGlobals();
  });

  it('posts the email with the key and idempotency key, and reports the provider id', async () => {
    fetchMock.mockResolvedValue(Response.json({ id: 'email_1' }));
    const full = { ...message, text: 'Hi', replyTo: 'team@toptech.es', headers: { 'List-Unsubscribe': '<x>' } };
    await expect(sendHttp({ apiKey: 're_x', message: full, idempotencyKey: 'k1' })).resolves.toEqual({
      status: 'sent',
      providerId: 'email_1',
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.resend.com/emails');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer re_x', 'Idempotency-Key': 'k1' });
    expect(JSON.parse(init.body as string)).toEqual({
      from: full.from,
      to: full.to,
      subject: full.subject,
      html: full.html,
      text: 'Hi',
      reply_to: 'team@toptech.es',
      headers: { 'List-Unsubscribe': '<x>' },
    });
  });

  it('sends no idempotency key when the caller has none', async () => {
    fetchMock.mockResolvedValue(Response.json({ id: 'email_1' }));
    await sendHttp({ apiKey: 're_x', message });
    expect((fetchMock.mock.calls[0] as [string, RequestInit])[1].headers).not.toHaveProperty('Idempotency-Key');
  });

  it('fails, retryable, without calling Resend when there is no key', async () => {
    await expect(sendHttp({ apiKey: undefined, message })).resolves.toMatchObject({
      status: 'failed',
      code: 'not_configured',
      retryable: true,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [422, { status: 'failed', code: 'refused', retryable: false }],
    [403, { status: 'failed', code: 'refused', retryable: false }],
    [429, { status: 'failed', code: 'rate_limited', retryable: true }],
    [409, { status: 'unconfirmed', code: 'provider_error' }],
    [503, { status: 'unconfirmed', code: 'provider_error' }],
  ])('classifies HTTP %i', async (status, expected) => {
    fetchMock.mockResolvedValue(
      Response.json({ statusCode: status, name: 'error', message: 'Invalid to buyer@example.com' }, { status }),
    );
    const result = await sendHttp({ apiKey: 're_x', message });
    expect(result).toMatchObject(expected);
    expect(result).toMatchObject({ reason: 'Invalid to [email]' });
  });

  it('keeps a non-JSON error body as the reason, without addresses', async () => {
    fetchMock.mockResolvedValue(new Response('bad gateway for buyer@example.com', { status: 502 }));
    const result = await sendHttp({ apiKey: 're_x', message });
    expect(result).toMatchObject({ status: 'unconfirmed', code: 'provider_error', reason: 'bad gateway for [email]' });
  });

  it('treats a network failure or a missing id as possibly sent, without the address', async () => {
    fetchMock.mockRejectedValueOnce(new Error('socket hang up for buyer@example.com'));
    const thrown = await sendHttp({ apiKey: 're_x', message });
    expect(thrown).toMatchObject({ status: 'unconfirmed', code: 'network_error' });
    expect(JSON.stringify(thrown)).not.toContain('buyer@example.com');

    fetchMock.mockResolvedValueOnce(Response.json({}));
    await expect(sendHttp({ apiKey: 're_x', message })).resolves.toMatchObject({
      status: 'unconfirmed',
      code: 'no_message_id',
    });
  });
});

describe('sendEmail (Resend SDK adapter)', () => {
  afterEach(() => sendMock.mockReset());

  it('passes the idempotency key and gives the same results as the HTTP adapter', async () => {
    sendMock.mockResolvedValueOnce({ data: { id: 'email_1' }, error: null });
    await expect(sendEmail({ apiKey: 're_x', message, idempotencyKey: 'k1' })).resolves.toEqual({
      status: 'sent',
      providerId: 'email_1',
    });
    expect(sendMock).toHaveBeenCalledWith(message, { idempotencyKey: 'k1' });

    sendMock.mockResolvedValueOnce({ data: null, error: { statusCode: 429, message: 'Too many' } });
    await expect(sendEmail({ apiKey: 're_x', message })).resolves.toMatchObject({
      status: 'failed',
      code: 'rate_limited',
      retryable: true,
    });
    sendMock.mockResolvedValueOnce({ data: null, error: { statusCode: null, message: 'Timed out' } });
    await expect(sendEmail({ apiKey: 're_x', message })).resolves.toMatchObject({
      status: 'unconfirmed',
      code: 'provider_error',
    });
    sendMock.mockRejectedValueOnce(new Error('socket hang up'));
    await expect(sendEmail({ apiKey: 're_x', message })).resolves.toMatchObject({ code: 'network_error' });
    sendMock.mockResolvedValueOnce({ data: {}, error: null });
    await expect(sendEmail({ apiKey: 're_x', message })).resolves.toMatchObject({ code: 'no_message_id' });
    await expect(sendEmail({ apiKey: undefined, message })).resolves.toMatchObject({ code: 'not_configured' });
  });
});

describe('delivery state machine', () => {
  const scheduled = (attempts: number) => ({ status: 'scheduled', attempts });

  it('retries a retryable failure with the backoff for that attempt, until the last one', () => {
    const report = { attempt: 1, status: 'unconfirmed' as const, retryable: true };
    expect(resolveAttempt(scheduled(1), report, 0)).toEqual({ kind: 'retry', delayMs: EMAIL_RETRY_DELAYS_MS[0] });
    expect(resolveAttempt(scheduled(EMAIL_MAX_ATTEMPTS), { ...report, attempt: EMAIL_MAX_ATTEMPTS }, 0)).toEqual({
      kind: 'final',
      status: 'unconfirmed',
    });
  });

  it('records a sent email with its time and provider id, and ignores stale or settled attempts', () => {
    const sent = { attempt: 2, status: 'sent' as const, retryable: false, providerId: 'e1' };
    expect(resolveAttempt(scheduled(2), sent, 42)).toEqual({
      kind: 'final',
      status: 'sent',
      sentAt: 42,
      providerId: 'e1',
    });
    expect(resolveAttempt(scheduled(3), sent, 42)).toEqual({ kind: 'ignore' });
    expect(resolveAttempt({ status: 'sent', attempts: 2 }, sent, 42)).toEqual({ kind: 'ignore' });
  });

  it('never retries a refusal', () => {
    const outcome = outcomeOf({ status: 'failed', code: 'refused', retryable: false, reason: 'Invalid' });
    expect(outcome).toMatchObject({ status: 'failed', retryable: false });
    expect(resolveAttempt(scheduled(1), { attempt: 1, ...outcome }, 0)).toEqual({ kind: 'final', status: 'failed' });
  });

  it('schedules the attempt again when its outcome cannot be recorded', async () => {
    const retryLater = vi.fn(async () => undefined);
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await runTransactionalSend({
      label: 'Test email',
      claim: async () => ({ attempt: 1 }),
      deliver: async () => ({ status: 'sent', retryable: false, providerId: 'e1' }),
      record: async () => {
        throw new Error('write conflict');
      },
      retryLater,
    });
    consoleError.mockRestore();
    expect(result).toEqual({ status: 'failed' });
    expect(retryLater).toHaveBeenCalledWith(EMAIL_RETRY_DELAYS_MS[0]);
  });
});

describe('email env', () => {
  it('knows the production deployment and the app URL', () => {
    expect(isProductionDeployment({ CONVEX_CLOUD_URL: 'https://happy-animal-123.convex.cloud' })).toBe(true);
    expect(isProductionDeployment({ CONVEX_CLOUD_URL: 'https://cool-otter-456.convex.cloud' })).toBe(false);
    expect(appUrl({ NEXT_PUBLIC_APP_URL: 'https://beta.example.com//' })).toBe('https://beta.example.com');
    expect(appUrl({})).toBe('https://www.toptech.es');
    expect(unsubscribeLinks('https://x.test', 'a b')).toEqual({
      page: 'https://x.test/unsubscribe?token=a%20b',
      oneClick: 'https://x.test/api/unsubscribe?token=a%20b',
    });
  });
});

describe('email document', () => {
  it('wraps the body in the branded shell with an optional footer', () => {
    const html = emailDocument({ lang: 'fr', bodyHtml: emailParagraph('Bonjour'), footerHtml: 'Pied' });
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<html lang="fr">');
    expect(html).toContain('TŌPTĒCH');
    expect(html).toContain('>Bonjour</p>');
    expect(html).toContain('>Pied</td>');
    expect(emailDocument({ lang: 'es', bodyHtml: '' })).not.toContain('padding-top:20px');
  });

  it('escapes button links and labels', () => {
    const button = emailButton('https://x.test/?a=1&b="2"', 'Go <now>');
    expect(button).toContain('href="https://x.test/?a=1&amp;b=&quot;2&quot;"');
    expect(button).toContain('>Go &lt;now&gt;</a>');
  });
});

describe('withdrawal admin notice', () => {
  async function seedRequest(t: ConvexTestHarness): Promise<Id<'withdrawalRequests'>> {
    return t.run(async (ctx) => {
      const userId = await ctx.db.insert('users', { email: 'ana@example.com', name: 'Ana' });
      const billingSubscriptionId = await ctx.db.insert('billingSubscriptions', {
        userId,
        planCode: 'pro_3m_150',
        status: 'active',
        createdAt: 1,
        updatedAt: 1,
      });
      return ctx.db.insert('withdrawalRequests', {
        userId,
        billingSubscriptionId,
        planCode: 'pro_3m_150',
        requestedAt: 1,
        status: 'received',
        source: 'in_app',
      });
    });
  }

  async function retries(t: ConvexTestHarness) {
    return t.run(async (ctx) =>
      (await ctx.db.system.query('_scheduled_functions').collect()).filter(
        (job) => job.name === 'withdrawalEmails:notifyAdmin',
      ),
    );
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv('RESEND_API_KEY', 're_test');
    vi.stubEnv('WITHDRAWAL_NOTIFY_TO', 'ops@example.com');
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    sendMock.mockReset();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it('retries a transient failure with the transactional backoff', async () => {
    const t = makeConvexTest();
    const requestId = await seedRequest(t);
    sendMock.mockResolvedValue({ data: null, error: { statusCode: 503, message: 'Down' } });

    await expect(t.action(internal.withdrawalEmails.notifyAdmin, { requestId })).resolves.toEqual({ sent: 0 });

    const [retry] = await retries(t);
    expect(retry.args[0]).toEqual({ requestId, attempt: 2 });
    expect(retry.scheduledTime - Date.now()).toBe(EMAIL_RETRY_DELAYS_MS[0]);
  });

  it('gives up on a refusal and after the last attempt', async () => {
    const t = makeConvexTest();
    const requestId = await seedRequest(t);
    sendMock.mockResolvedValue({ data: null, error: { statusCode: 422, message: 'Invalid' } });
    await t.action(internal.withdrawalEmails.notifyAdmin, { requestId });
    sendMock.mockResolvedValue({ data: null, error: { statusCode: 503, message: 'Down' } });
    await t.action(internal.withdrawalEmails.notifyAdmin, { requestId, attempt: EMAIL_MAX_ATTEMPTS });
    expect(await retries(t)).toHaveLength(0);
  });
});

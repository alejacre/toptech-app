// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { internal } from '../../../convex/_generated/api';
import { authCodeEmailHtml, sendAuthCodeEmail } from '../../../convex/auth';
import { makeConvexTest } from '../_convex-test-setup';

describe('auth email throttle', () => {
  it('allows three verification emails per address per hour, then refuses', async () => {
    const t = makeConvexTest();
    const send = () => t.mutation(internal.authEmailThrottle.consume, { email: 'ana@example.com', kind: 'verify' });
    expect([await send(), await send(), await send()]).toEqual([true, true, true]);
    expect(await send()).toBe(false);
  });

  it('counts case and +tag variants of one inbox together', async () => {
    const t = makeConvexTest();
    for (const email of ['Ana@Example.com', 'ana+1@example.com', ' ana@example.com ']) {
      expect(await t.mutation(internal.authEmailThrottle.consume, { email, kind: 'reset' })).toBe(true);
    }
    expect(await t.mutation(internal.authEmailThrottle.consume, { email: 'ana+2@example.com', kind: 'reset' })).toBe(
      false,
    );
  });

  it('folds Gmail dot variants into one inbox, but not dots on other domains', async () => {
    const t = makeConvexTest();
    for (const email of ['ana.lopez@gmail.com', 'analopez@gmail.com', 'a.na.lopez+x@googlemail.com']) {
      expect(await t.mutation(internal.authEmailThrottle.consume, { email, kind: 'verify' })).toBe(true);
    }
    expect(await t.mutation(internal.authEmailThrottle.consume, { email: 'An.aLopez@Gmail.com', kind: 'verify' })).toBe(
      false,
    );
    expect(
      await t.mutation(internal.authEmailThrottle.consume, { email: 'ana.lopez@example.com', kind: 'verify' }),
    ).toBe(true);
  });

  it('keeps verification and reset budgets apart and stores no plain address', async () => {
    const t = makeConvexTest();
    for (let i = 0; i < 3; i++) {
      await t.mutation(internal.authEmailThrottle.consume, { email: 'ana@example.com', kind: 'verify' });
    }
    expect(await t.mutation(internal.authEmailThrottle.consume, { email: 'ana@example.com', kind: 'reset' })).toBe(
      true,
    );
    const rows = await t.run((ctx) => ctx.db.query('ipRateLimits').collect());
    expect(rows.some((row) => row.ip.includes('ana'))).toBe(false);
  });

  it('opens a fresh window after an hour', async () => {
    vi.useFakeTimers();
    try {
      const t = makeConvexTest();
      for (let i = 0; i < 3; i++) {
        await t.mutation(internal.authEmailThrottle.consume, { email: 'ana@example.com', kind: 'verify' });
      }
      vi.advanceTimersByTime(60 * 60 * 1000 + 1);
      expect(await t.mutation(internal.authEmailThrottle.consume, { email: 'ana@example.com', kind: 'verify' })).toBe(
        true,
      );
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('sendAuthCodeEmail', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('refuses without calling Resend once the address is over its budget', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('RESEND_API_KEY', 're_test');
    const ctx = { runMutation: vi.fn().mockResolvedValue(false) };

    await expect(sendAuthCodeEmail(ctx, 'verify', 'ana@example.com', '123456')).rejects.toThrow(
      /AUTH_EMAIL_RATE_LIMITED/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends while within budget and keeps the address out of the error', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response('boom ana@example.com', { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('RESEND_API_KEY', 're_test');
    const ctx = { runMutation: vi.fn().mockResolvedValue(true) };

    const error = await sendAuthCodeEmail(ctx, 'reset', 'ana@example.com', '123456').catch((e: Error) => e);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(error).toBeInstanceOf(Error);
    expect(String(error)).not.toContain('ana@example.com');
  });

  it('fails when Resend is not configured, so the user can ask for a new code', async () => {
    vi.stubGlobal('fetch', vi.fn());
    vi.stubEnv('RESEND_API_KEY', '');
    const ctx = { runMutation: vi.fn().mockResolvedValue(true) };

    await expect(sendAuthCodeEmail(ctx, 'verify', 'ana@example.com', '123456')).rejects.toThrow(/not_configured/);
  });

  it('sends the code in the shared TŌPTĒCH email, in the locale of the sign-in, with a plain-text part', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ id: 'email_1' }));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('RESEND_API_KEY', 're_test');
    const ctx = { runMutation: vi.fn().mockResolvedValue(true) };

    await sendAuthCodeEmail(ctx, 'verify', 'ana@example.com', '482913', 'https://www.toptech.es?locale=en');
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body) as {
      from: string;
      to: string;
      subject: string;
      html: string;
      text: string;
    };

    expect(sent.from).toBe('TŌPTĒCH <admin@toptech.es>');
    expect(sent.to).toBe('ana@example.com');
    expect(sent.subject).toBe('Verify your email \u2014 TŌPTĒCH');
    expect(sent.html).toBe(
      authCodeEmailHtml(
        'en',
        {
          subject: sent.subject,
          heading: 'Verify your email',
          body: 'Use this code to complete your TŌPTĒCH sign-up:',
          footer: 'If you did not create a TŌPTĒCH account, ignore this email.',
        },
        '482913',
      ),
    );
    expect(sent.text).toBe(
      'Verify your email\n\nUse this code to complete your TŌPTĒCH sign-up:\n\n482913\n\nIf you did not create a TŌPTĒCH account, ignore this email.',
    );
  });
});

describe('authCodeEmailHtml', () => {
  const copy = { subject: 's', heading: 'Verifica tu email', body: 'Usa este código:', footer: 'Ignóralo.' };

  it('puts the wordmark first, then the heading, the line, the code and the footer, in the brand palette', () => {
    const html = authCodeEmailHtml('es', copy, '482913');
    expect(html).toContain('<html lang="es">');
    const order = ['>TŌPTĒCH<', 'Verifica tu email', 'Usa este código:', '482913', 'Ignóralo.'].map((part) =>
      html.indexOf(part),
    );
    expect(order.every((at, index) => at >= 0 && (index === 0 || at > order[index - 1]))).toBe(true);
    expect(html).toContain('background:#FBFAF8');
    expect(html).toMatch(/background:#E8F7F7;[^>]*><span[^>]*>482913</);
    expect(html).not.toMatch(/#999|#666|#f5f5f5|#1a1a1a|font-family: sans-serif/i);
  });

  it('escapes the copy and the code', () => {
    expect(authCodeEmailHtml('es', { ...copy, heading: '<b>x</b>' }, '<1>')).not.toMatch(/<b>x<\/b>|<1>/);
  });
});

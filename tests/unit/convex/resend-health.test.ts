// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { internal } from '../../../convex/_generated/api';
import { alertMessage, probeSendKey, REALERT_MS } from '../../../convex/resendHealth';
import { makeConvexTest } from '../_convex-test-setup';

type Call = { url: string; init?: RequestInit };
let calls: Call[] = [];
/** Resend's answer to the key probe (`/domains`); the alert send (`/emails`) answers 200. */
let probe: () => Response;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const restricted = () => json(401, { name: 'restricted_api_key', message: 'only send' });
const invalid = () => json(400, { name: 'validation_error', message: 'API key is invalid' });

beforeEach(() => {
  calls = [];
  probe = restricted;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/domains')) return probe();
      return json(200, { id: 'alert-1' });
    }),
  );
  vi.stubEnv('RESEND_HEALTH_ENABLED', 'true');
  vi.stubEnv('RESEND_API_KEY', 're_send');
  vi.stubEnv('RESEND_ALERT_API_KEY', 're_alert');
  vi.stubEnv('RESEND_ALERT_FROM', 'Alertas <alertas@mail.example.com>');
  vi.stubEnv('RESEND_ALERT_TO', 'owner@example.com');
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const alerts = () => calls.filter((c) => c.url.endsWith('/emails'));
const alertBody = (i: number) => JSON.parse(String(alerts()[i].init?.body)) as { subject: string; to: string[] };

describe('probeSendKey', () => {
  it('reads a send-only key refused on /domains as valid, a 200 as valid, a validation error as invalid', async () => {
    expect(await probeSendKey('re_x')).toBe('ok');
    probe = () => json(200, { data: [] });
    expect(await probeSendKey('re_x')).toBe('ok');
    probe = invalid;
    expect(await probeSendKey('re_x')).toBe('invalid');
    probe = () => json(503, {});
    expect(await probeSendKey('re_x')).toBe('unreachable');
    // A proxy page or an unknown 4xx is not proof the key is bad.
    probe = () => new Response('<html>blocked</html>', { status: 403 });
    expect(await probeSendKey('re_x')).toBe('unreachable');
    probe = () => json(401, { name: 'invalid_api_key' });
    expect(await probeSendKey('re_x')).toBe('invalid');
    expect(await probeSendKey('')).toBe('missing');
  });
});

describe('hourly check', () => {
  it('stays quiet while the key works', async () => {
    const t = makeConvexTest();
    expect(await t.action(internal.resendHealth.check, {})).toEqual({ status: 'ok', notified: null });
    expect(alerts()).toEqual([]);
  });

  it('alerts with the alert key when the send key breaks, again only after 6 h, and once on recovery', async () => {
    vi.useFakeTimers();
    const t = makeConvexTest();
    probe = invalid;
    expect(await t.action(internal.resendHealth.check, {})).toEqual({ status: 'invalid', notified: 'broken' });
    expect(alerts()).toHaveLength(1);
    expect(alerts()[0].init?.headers).toMatchObject({ Authorization: 'Bearer re_alert' });
    expect(alertBody(0)).toMatchObject({
      to: ['owner@example.com'],
      subject: expect.stringContaining('No sale ningún email'),
    });

    vi.advanceTimersByTime(60 * 60 * 1000);
    await t.action(internal.resendHealth.check, {});
    expect(alerts()).toHaveLength(1);

    vi.advanceTimersByTime(REALERT_MS);
    await t.action(internal.resendHealth.check, {});
    expect(alerts()).toHaveLength(2);

    probe = restricted;
    expect(await t.action(internal.resendHealth.check, {})).toEqual({ status: 'ok', notified: 'recovered' });
    expect(alertBody(2).subject).toContain('vuelven a salir');
    await t.action(internal.resendHealth.check, {});
    expect(alerts()).toHaveLength(3);
  });

  it('needs three unreachable runs in a row before alerting', async () => {
    const t = makeConvexTest();
    probe = () => json(503, {});
    await t.action(internal.resendHealth.check, {});
    await t.action(internal.resendHealth.check, {});
    expect(alerts()).toEqual([]);
    expect(await t.action(internal.resendHealth.check, {})).toMatchObject({ notified: 'broken' });
  });

  it('retries the alert next hour when it could not be sent', async () => {
    const t = makeConvexTest();
    probe = invalid;
    vi.stubEnv('RESEND_ALERT_API_KEY', '');
    expect(await t.action(internal.resendHealth.check, {})).toEqual({ status: 'invalid', notified: null });
    vi.stubEnv('RESEND_ALERT_API_KEY', 're_alert');
    expect(await t.action(internal.resendHealth.check, {})).toEqual({ status: 'invalid', notified: 'broken' });
  });

  it('does nothing outside production unless enabled', async () => {
    vi.stubEnv('RESEND_HEALTH_ENABLED', '');
    const t = makeConvexTest();
    expect(await t.action(internal.resendHealth.check, {})).toEqual({ status: 'skipped', notified: null });
    expect(calls).toEqual([]);
  });
});

describe('edge cases', () => {
  it('keeps the outage start through an unreachable blip and in a retried recovery email', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2026, 10, 25, 10, 0));
    const t = makeConvexTest();
    probe = invalid;
    await t.action(internal.resendHealth.check, {});
    vi.advanceTimersByTime(60 * 60 * 1000);
    probe = () => json(503, {});
    await t.action(internal.resendHealth.check, {});
    vi.advanceTimersByTime(REALERT_MS);
    probe = invalid;
    await t.action(internal.resendHealth.check, {});
    expect(alerts()).toHaveLength(2);
    expect(JSON.parse(String(alerts()[1].init?.body)).text).toContain('25/11/2026, 11:00');

    // The recovery email fails once: retried next hour, still with the start time.
    probe = restricted;
    vi.stubEnv('RESEND_ALERT_API_KEY', '');
    expect(await t.action(internal.resendHealth.check, {})).toEqual({ status: 'ok', notified: null });
    vi.stubEnv('RESEND_ALERT_API_KEY', 're_alert');
    expect(await t.action(internal.resendHealth.check, {})).toEqual({ status: 'ok', notified: 'recovered' });
    expect(JSON.parse(String(alerts()[2].init?.body)).text).toContain('25/11/2026, 11:00');
    await t.action(internal.resendHealth.check, {});
    expect(alerts()).toHaveLength(3);
  });

  it('sends no recovery email for an outage whose alert never went out', async () => {
    const t = makeConvexTest();
    probe = invalid;
    vi.stubEnv('RESEND_ALERT_API_KEY', '');
    await t.action(internal.resendHealth.check, {});
    vi.stubEnv('RESEND_ALERT_API_KEY', 're_alert');
    probe = restricted;
    expect(await t.action(internal.resendHealth.check, {})).toEqual({ status: 'ok', notified: null });
    expect(alerts()).toEqual([]);
  });
});

describe('alertMessage', () => {
  it('says what fails, since when and what to do', () => {
    const m = alertMessage('broken', 'invalid', Date.UTC(2026, 10, 25, 10, 40), 'PROD');
    expect(m.text).toContain('Resend rechaza la clave');
    expect(m.text).toContain('25/11/2026');
    expect(m.text).toContain('RESEND_API_KEY');
  });
});

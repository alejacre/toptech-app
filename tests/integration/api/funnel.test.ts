// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  setupIntegrationMocks,
  resetIntegrationMocks,
  mockConvexMutation,
  makeBrowserRequest,
} from './integration-helpers';

setupIntegrationMocks();

import { POST } from '@/app/api/funnel/route';

const makeRequest = (body: unknown, userAgent?: string) =>
  makeBrowserRequest('http://localhost:3000/api/funnel', body, userAgent);

describe('POST /api/funnel (audit CONV-01)', () => {
  const record = vi.fn(async (_args: unknown) => null);
  const rateLimit = vi.fn(async (_args: unknown) => ({ allowed: true, remaining: 10, resetTime: 0 }));

  beforeEach(() => {
    resetIntegrationMocks();
    record.mockClear();
    rateLimit.mockClear();
    mockConvexMutation('ipRateLimit:checkAndIncrement', rateLimit);
    mockConvexMutation('funnelCounts:record', record);
    vi.stubEnv('STRIPE_WEBHOOK_BRIDGE_SECRET', 'bridge-secret');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('records a pricing view through the bridge, behind the IP rate limit', async () => {
    const res = await POST(makeRequest({ step: 'pricing_viewed' }));
    expect(res.status).toBe(204);
    expect(rateLimit).toHaveBeenCalledWith(expect.objectContaining({ endpoint: '/api/funnel' }));
    expect(record).toHaveBeenCalledWith({ bridgeSecret: 'bridge-secret', step: 'pricing_viewed' });
  });

  it('rejects steps the browser may not report (checkout, purchase, signup are server-side)', async () => {
    for (const step of ['checkout_started', 'purchase_completed', 'signup_completed', 'anything']) {
      const res = await POST(makeRequest({ step }));
      expect(res.status).toBe(400);
    }
    expect(record).not.toHaveBeenCalled();
  });

  it('rejects malformed bodies', async () => {
    const res = await POST(makeRequest('not json'));
    expect(res.status).toBe(400);
    expect(record).not.toHaveBeenCalled();
  });

  it('accepts but drops crawler views so bots do not inflate the funnel', async () => {
    const res = await POST(makeRequest({ step: 'pricing_viewed' }, 'Googlebot/2.1 (+http://www.google.com/bot.html)'));
    expect(res.status).toBe(204);
    expect(record).not.toHaveBeenCalled();
  });

  it('returns 429 and records nothing once the IP is over its limit', async () => {
    rateLimit.mockResolvedValueOnce({ allowed: false, remaining: 0, resetTime: 0 });
    const res = await POST(makeRequest({ step: 'pricing_viewed' }));
    expect(res.status).toBe(429);
    expect(record).not.toHaveBeenCalled();
  });

  it('retries a failed count and reports a lost one to errorLogs instead of swallowing it', async () => {
    const submit = vi.fn(async (_args: unknown) => null);
    mockConvexMutation('errorLogs:submit', submit);
    record.mockRejectedValue(new Error('convex down'));
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const res = await POST(makeRequest({ step: 'pricing_viewed' }));

    expect(res.status).toBe(204);
    expect(record).toHaveBeenCalledTimes(2);
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({ feature: 'funnel', errorType: 'funnel_record_failed', phase: 'pricing_viewed' }),
    );
    record.mockReset();
    record.mockResolvedValue(null);
  });
});

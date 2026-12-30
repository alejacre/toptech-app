// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  setupIntegrationMocks,
  resetIntegrationMocks,
  mockConvexMutation,
  makeBrowserRequest,
} from './integration-helpers';

setupIntegrationMocks();

import { POST } from '@/app/api/career-diagnostic/funnel/route';

const makeRequest = (body: unknown, userAgent?: string) =>
  makeBrowserRequest('http://localhost:3000/api/career-diagnostic/funnel', body, userAgent);

const started = { step: 'started', formVersion: 'long-v1', origin: { utm_source: 'newsletter' } };

describe('POST /api/career-diagnostic/funnel', () => {
  const record = vi.fn(async (_args: unknown) => null);
  const rateLimit = vi.fn(async (_args: unknown) => ({ allowed: true, remaining: 10, resetTime: 0 }));

  beforeEach(() => {
    resetIntegrationMocks();
    record.mockClear();
    rateLimit.mockClear();
    mockConvexMutation('ipRateLimit:checkAndIncrement', rateLimit);
    mockConvexMutation('diagnosticFunnel:record', record);
    vi.stubEnv('STRIPE_WEBHOOK_BRIDGE_SECRET', 'bridge-secret');
    vi.stubEnv('CAREER_DIAGNOSTIC_ENABLED', 'true');
    vi.stubEnv('NEXT_PUBLIC_OFFER_ENABLED', 'true');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('records a step through the bridge, behind the IP rate limit', async () => {
    const res = await POST(makeRequest(started));
    expect(res.status).toBe(204);
    expect(rateLimit).toHaveBeenCalledWith(expect.objectContaining({ endpoint: '/api/career-diagnostic/funnel' }));
    expect(record).toHaveBeenCalledWith({ bridgeSecret: 'bridge-secret', ...started });
  });

  it('is not found while the launch flag is off', async () => {
    vi.stubEnv('CAREER_DIAGNOSTIC_ENABLED', 'false');
    expect((await POST(makeRequest(started))).status).toBe(404);
    expect(record).not.toHaveBeenCalled();
  });

  it('rejects unknown steps, forms and origin keys', async () => {
    for (const body of [
      { ...started, step: 'lead' },
      { ...started, formVersion: 'v9' },
      { ...started, origin: { email: 'a@b.c' } },
      'not json',
    ]) {
      expect((await POST(makeRequest(body))).status).toBe(400);
    }
    expect(record).not.toHaveBeenCalled();
  });

  it('accepts but drops crawler hits', async () => {
    const res = await POST(makeRequest(started, 'Googlebot/2.1 (+http://www.google.com/bot.html)'));
    expect(res.status).toBe(204);
    expect(record).not.toHaveBeenCalled();
  });
});

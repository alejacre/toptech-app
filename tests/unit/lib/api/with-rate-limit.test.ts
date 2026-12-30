import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

const mockMutation = vi.fn();

vi.mock('@/lib/convex-client', () => ({
  getConvexClient: () => ({ mutation: mockMutation }),
}));

vi.mock('../../../convex/_generated/api', () => ({
  api: {
    ipRateLimit: { checkAndIncrement: 'ipRateLimit:checkAndIncrement' },
  },
}));

vi.mock('@/lib/constants/api', () => ({
  RATE_LIMITS: { default: { windowMs: 3600000, maxRequests: 15 } },
}));

vi.mock('@/lib/utils', () => ({
  getClientIp: () => '127.0.0.1',
}));

import { checkRateLimit, checkUserRouteBudget, withRateLimit, withUserRateLimit } from '@/lib/api/with-rate-limit';

const mockHandler = vi.fn<(req: NextRequest) => Promise<NextResponse>>(() =>
  Promise.resolve(NextResponse.json({ success: true })),
);

describe('withRateLimit', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should pass through when rate limit allows', async () => {
    mockMutation.mockResolvedValue({ allowed: true });

    const wrapped = withRateLimit(mockHandler);
    const request = new NextRequest('http://localhost/api/test');
    const response = await wrapped(request);

    expect(response.status).toBe(200);
    expect(mockHandler).toHaveBeenCalledOnce();
  });

  it('should return 429 when rate limit is exceeded', async () => {
    mockMutation.mockResolvedValue({ allowed: false });

    const wrapped = withRateLimit(mockHandler);
    const request = new NextRequest('http://localhost/api/test');
    const response = await wrapped(request);
    const data = await response.json();

    expect(response.status).toBe(429);
    expect(data.success).toBe(false);
    expect(mockHandler).not.toHaveBeenCalled();
  });

  it('should return 503 when Convex throws (fail-closed)', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockMutation.mockRejectedValue(new Error('Convex unavailable'));

    const wrapped = withRateLimit(mockHandler);
    const request = new NextRequest('http://localhost/api/test');
    const response = await wrapped(request);

    expect(response.status).toBe(503);
    expect(mockHandler).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('should use custom config when provided', async () => {
    mockMutation.mockResolvedValue({ allowed: true });
    const customConfig = { windowMs: 1000, maxRequests: 5 };

    const wrapped = withRateLimit(mockHandler, customConfig);
    const request = new NextRequest('http://localhost/api/test');
    await wrapped(request);

    const callArgs = mockMutation.mock.calls[0][1];
    expect(callArgs.windowMs).toBe(1000);
    expect(callArgs.maxRequests).toBe(5);
  });

  it('should extract endpoint pathname from request URL', async () => {
    mockMutation.mockResolvedValue({ allowed: true });

    const wrapped = withRateLimit(mockHandler);
    const request = new NextRequest('http://localhost/api/salary-insights?locale=es');
    await wrapped(request);

    const callArgs = mockMutation.mock.calls[0][1];
    expect(callArgs.endpoint).toBe('/api/salary-insights');
  });

  it('should extract nested endpoint path correctly', async () => {
    mockMutation.mockResolvedValue({ allowed: true });

    const wrapped = withRateLimit(mockHandler);
    const request = new NextRequest('http://localhost/api/billing/checkout');
    await wrapped(request);

    const callArgs = mockMutation.mock.calls[0][1];
    expect(callArgs.endpoint).toBe('/api/billing/checkout');
  });

  it('checkRateLimit buckets by the given key and returns null while allowed', async () => {
    mockMutation.mockResolvedValue({ allowed: true });
    const config = { windowMs: 1000, maxRequests: 5 };

    expect(await checkRateLimit('oauth-client:abc', '/api/oauth/token', config)).toBeNull();
    expect(mockMutation.mock.calls[0][1]).toMatchObject({
      ip: 'oauth-client:abc',
      endpoint: '/api/oauth/token',
      windowMs: 1000,
      maxRequests: 5,
    });
  });

  it('checkRateLimit returns 429 when spent and 503 when Convex fails (fail-closed)', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const config = { windowMs: 1000, maxRequests: 5 };
    mockMutation.mockResolvedValueOnce({ allowed: false });
    expect((await checkRateLimit('k', '/e', config))?.status).toBe(429);
    mockMutation.mockRejectedValueOnce(new Error('down'));
    expect((await checkRateLimit('k', '/e', config))?.status).toBe(503);
    consoleError.mockRestore();
  });
});

describe('per-user route budget', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('counts the route in one bucket per user, the same key for the web route and the MCP tool', async () => {
    mockMutation.mockResolvedValue({ allowed: true });

    expect(await checkUserRouteBudget('user_1', '/api/extract-job')).toBeNull();

    expect(mockMutation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ ip: 'user:user_1', endpoint: '/api/extract-job', windowMs: 3600000, maxRequests: 15 }),
    );
  });

  it('withUserRateLimit runs the handler on the signed-in user bucket of the request path', async () => {
    mockMutation.mockResolvedValue({ allowed: true });
    const handler = vi.fn(async () => NextResponse.json({ success: true }));
    const auth = { userId: 'user_1' };

    const response = await withUserRateLimit(handler)(new NextRequest('http://localhost/api/onboarding/profile'), auth);

    expect(response.status).toBe(200);
    expect(handler).toHaveBeenCalledWith(expect.any(NextRequest), auth);
    expect(mockMutation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ ip: 'user:user_1', endpoint: '/api/onboarding/profile' }),
    );
  });

  it('withUserRateLimit answers 429 without running the handler when the user bucket is spent', async () => {
    mockMutation.mockResolvedValue({ allowed: false });
    const handler = vi.fn(async () => NextResponse.json({ success: true }));

    const response = await withUserRateLimit(handler)(new NextRequest('http://localhost/api/extract-job'), {
      userId: 'user_1',
    });

    expect(response.status).toBe(429);
    expect(handler).not.toHaveBeenCalled();
  });
});

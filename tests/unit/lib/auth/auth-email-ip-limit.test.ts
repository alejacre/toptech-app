// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const mockMutation = vi.fn();

vi.mock('@/lib/convex-client', () => ({
  getConvexClient: () => ({ mutation: mockMutation }),
}));

import { limitAuthEmailByIp } from '@/lib/auth/auth-email-ip-limit';

function authPost(params: Record<string, unknown>, provider = 'password'): NextRequest {
  return new NextRequest('https://www.toptech.es/api/auth', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.7' },
    body: JSON.stringify({ action: 'auth:signIn', args: { provider, params } }),
  });
}

describe('limitAuthEmailByIp', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockMutation.mockResolvedValue({ allowed: true, remaining: 1, resetTime: 0 });
  });

  it('counts sign-up and reset requests against one per-IP bucket', async () => {
    expect(await limitAuthEmailByIp(authPost({ flow: 'signUp', email: 'a@example.com' }))).toBeNull();
    expect(await limitAuthEmailByIp(authPost({ flow: 'reset', email: 'a@example.com' }))).toBeNull();
    expect(mockMutation).toHaveBeenCalledTimes(2);
    for (const [, args] of mockMutation.mock.calls) {
      expect(args).toMatchObject({ ip: '203.0.113.7', endpoint: '/api/auth:email' });
    }
  });

  it('answers 429 with the code the auth form understands once the bucket is full', async () => {
    mockMutation.mockResolvedValue({ allowed: false, remaining: 0, resetTime: 0 });
    const response = await limitAuthEmailByIp(authPost({ flow: 'signUp', email: 'a@example.com' }));
    expect(response?.status).toBe(429);
    expect(await response?.json()).toEqual({ error: 'AUTH_EMAIL_RATE_LIMITED' });
  });

  it('fails open when the limiter is down: the per-inbox budget in Convex still applies', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockMutation.mockRejectedValue(new Error('convex down'));
    expect(await limitAuthEmailByIp(authPost({ flow: 'signUp', email: 'a@example.com' }))).toBeNull();
    consoleError.mockRestore();
  });
});

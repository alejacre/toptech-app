// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';
import { getFunctionName } from 'convex/server';

const mockGetAuthedConvexClient = vi.fn();
const mockGetBearerConvexClient = vi.fn();

vi.mock('@/lib/server/convex-auth-client', () => ({
  getAuthedConvexClient: () => mockGetAuthedConvexClient(),
  getBearerConvexClient: (token: string) => mockGetBearerConvexClient(token),
}));

vi.mock('../../../convex/_generated/api', () => ({
  api: {
    users: { currentUser: 'users:currentUser' },
  },
}));

import { withAuth } from '@/lib/api/with-auth';

const mockHandler = vi.fn<(req: NextRequest, auth: unknown) => Promise<NextResponse>>(() =>
  Promise.resolve(NextResponse.json({ success: true })),
);

describe('withAuth', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should return 401 when convex client is null (no token)', async () => {
    mockGetAuthedConvexClient.mockResolvedValue(null);

    const wrapped = withAuth(mockHandler);
    const request = new NextRequest('http://localhost/api/test');
    const response = await wrapped(request);
    const data = await response.json();

    expect(response.status).toBe(401);
    expect(data.success).toBe(false);
    expect(mockHandler).not.toHaveBeenCalled();
  });

  it('should return 401 when user has no email', async () => {
    const mockConvex = { query: vi.fn().mockResolvedValue({ name: 'Test' }) };
    mockGetAuthedConvexClient.mockResolvedValue(mockConvex);

    const wrapped = withAuth(mockHandler);
    const request = new NextRequest('http://localhost/api/test');
    const response = await wrapped(request);

    expect(response.status).toBe(401);
    expect(mockHandler).not.toHaveBeenCalled();
  });

  it('should return 401 when user query returns null', async () => {
    const mockConvex = { query: vi.fn().mockResolvedValue(null) };
    mockGetAuthedConvexClient.mockResolvedValue(mockConvex);

    const wrapped = withAuth(mockHandler);
    const request = new NextRequest('http://localhost/api/test');
    const response = await wrapped(request);

    expect(response.status).toBe(401);
  });

  it('should call handler with AuthContext when auth succeeds', async () => {
    const mockConvex = {
      query: vi.fn().mockResolvedValue({ email: 'user@example.com' }),
    };
    mockGetAuthedConvexClient.mockResolvedValue(mockConvex);

    const wrapped = withAuth(mockHandler);
    const request = new NextRequest('http://localhost/api/test');
    const response = await wrapped(request);

    expect(response.status).toBe(200);
    expect(mockHandler).toHaveBeenCalledWith(request, {
      email: 'user@example.com',
      convex: mockConvex,
    });
  });

  it('should return 500 when getAuthedConvexClient throws', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockGetAuthedConvexClient.mockRejectedValue(new Error('Connection failed'));

    const wrapped = withAuth(mockHandler);
    const request = new NextRequest('http://localhost/api/test');
    const response = await wrapped(request);

    expect(response.status).toBe(500);
    expect(mockHandler).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('should return 500 when handler throws', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const mockConvex = {
      query: vi.fn().mockResolvedValue({ email: 'user@example.com' }),
    };
    mockGetAuthedConvexClient.mockResolvedValue(mockConvex);

    const throwingHandler = vi.fn().mockRejectedValue(new Error('Handler exploded'));
    const wrapped = withAuth(throwingHandler);
    const request = new NextRequest('http://localhost/api/test');
    const response = await wrapped(request);

    expect(response.status).toBe(500);
    expect(throwingHandler).toHaveBeenCalledOnce();
    consoleError.mockRestore();
  });
});

describe('withAuth cross-site requests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAuthedConvexClient.mockResolvedValue({
      query: vi.fn().mockResolvedValue({ email: 'ana@example.com' }),
    });
  });

  function post(origin?: string): NextRequest {
    return new NextRequest('https://www.toptech.es/api/test', {
      method: 'POST',
      body: '{}',
      headers: origin ? { origin } : {},
    });
  }

  it('refuses a state-changing request sent from another site', async () => {
    const response = await withAuth(mockHandler)(post('https://evil.toptech.es'));
    expect(response.status).toBe(403);
    expect(mockHandler).not.toHaveBeenCalled();
  });

  it('accepts same-origin requests and requests without an Origin header', async () => {
    expect((await withAuth(mockHandler)(post('https://www.toptech.es'))).status).toBe(200);
    expect((await withAuth(mockHandler)(post())).status).toBe(200);
    expect(mockHandler).toHaveBeenCalledTimes(2);
  });
});

describe('withAuth with a native Bearer token', () => {
  const JWT = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1c2VyfHNlc3Npb24ifQ.c2lnbmF0dXJl';
  const convexRejection = (code: string) =>
    new Error(JSON.stringify({ code, message: 'Could not verify OIDC token claim.' }));

  beforeEach(() => {
    vi.clearAllMocks();
  });

  function bearerPost(authorization: string, origin?: string): NextRequest {
    return new NextRequest('https://www.toptech.es/api/test', {
      method: 'POST',
      body: '{}',
      headers: { authorization, ...(origin ? { origin } : {}) },
    });
  }

  it('resolves the user from the token through Convex and never reads the cookie', async () => {
    const convex = { query: vi.fn().mockResolvedValue({ email: 'ana@example.com' }) };
    mockGetBearerConvexClient.mockReturnValue(convex);

    const request = bearerPost(`Bearer ${JWT}`);
    const response = await withAuth(mockHandler)(request);

    expect(response.status).toBe(200);
    expect(mockGetBearerConvexClient).toHaveBeenCalledWith(JWT);
    expect(getFunctionName(convex.query.mock.calls[0]?.[0])).toBe('users:currentUser');
    expect(mockGetAuthedConvexClient).not.toHaveBeenCalled();
    expect(mockHandler.mock.calls[0]?.[0]).toBe(request);
    expect(mockHandler.mock.calls[0]?.[1]).toEqual({ email: 'ana@example.com', convex });
  });

  it('accepts the scheme in any case, as RFC 9110 allows', async () => {
    mockGetBearerConvexClient.mockReturnValue({ query: vi.fn().mockResolvedValue({ email: 'ana@example.com' }) });

    expect((await withAuth(mockHandler)(bearerPost(`bearer ${JWT}`))).status).toBe(200);
  });

  it.each(['Unauthenticated', 'InvalidAuthHeader', 'NoAuthProvider'])(
    'returns 401 when Convex rejects the token (%s), never a 500 or an anonymous call',
    async (code) => {
      const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
      mockGetBearerConvexClient.mockReturnValue({ query: vi.fn().mockRejectedValue(convexRejection(code)) });

      const response = await withAuth(mockHandler)(bearerPost(`Bearer ${JWT}`));

      expect(response.status).toBe(401);
      expect(response.headers.get('www-authenticate')).toBe('Bearer error="invalid_token"');
      expect(mockHandler).not.toHaveBeenCalled();
      expect(mockGetAuthedConvexClient).not.toHaveBeenCalled();
      consoleError.mockRestore();
    },
  );

  it('returns 401 when the token is valid but its user no longer exists', async () => {
    mockGetBearerConvexClient.mockReturnValue({ query: vi.fn().mockResolvedValue(null) });

    const response = await withAuth(mockHandler)(bearerPost(`Bearer ${JWT}`));

    expect(response.status).toBe(401);
    expect(mockHandler).not.toHaveBeenCalled();
  });

  it.each([
    ['an empty Bearer value', 'Bearer '],
    ['a value that is not a JWT', 'Bearer not-a-jwt'],
    ['two tokens', `Bearer ${JWT} ${JWT}`],
    ['another scheme', 'Basic dXNlcjpwYXNz'],
    ['an oversized token', `Bearer ${'a'.repeat(9000)}.b.c`],
  ])('returns 401 for %s without calling Convex or falling back to the cookie', async (_label, header) => {
    const response = await withAuth(mockHandler)(bearerPost(header));

    expect(response.status).toBe(401);
    expect(mockGetBearerConvexClient).not.toHaveBeenCalled();
    expect(mockGetAuthedConvexClient).not.toHaveBeenCalled();
    expect(mockHandler).not.toHaveBeenCalled();
  });

  it('still returns 500 when Convex fails for a reason other than the token', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockGetBearerConvexClient.mockReturnValue({ query: vi.fn().mockRejectedValue(new Error('fetch failed')) });

    const response = await withAuth(mockHandler)(bearerPost(`Bearer ${JWT}`));

    expect(response.status).toBe(500);
    expect(mockHandler).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  it('refuses a Bearer request sent from another site like any other', async () => {
    const response = await withAuth(mockHandler)(bearerPost(`Bearer ${JWT}`, 'https://evil.example.com'));

    expect(response.status).toBe(403);
    expect(mockGetBearerConvexClient).not.toHaveBeenCalled();
  });
});

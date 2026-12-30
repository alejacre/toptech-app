// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { setupApiRouteMocks, resetApiRouteMocks } from './helpers';
import {
  mockConvexMutation,
  mockConvexQuery,
  mockUnauthenticatedUser,
  silenceConsoleError,
} from './integration-helpers';

setupApiRouteMocks();

import { GET } from '@/app/api/admin/clarity/route';

const ADMIN_KEY = 'test-admin-key-placeholder';
const CLARITY_TOKEN = 'test-clarity-token-placeholder';
const CLARITY_ROWS = [{ metricName: 'Traffic', information: [{ sessionsCount: '12' }] }];

function clarityRequest(query = '', headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(`http://localhost/api/admin/clarity${query}`, { headers });
}

describe('GET /api/admin/clarity', () => {
  const fetchMock = vi.fn();
  const rateLimit = vi.fn();
  let restoreConsole: () => void;

  function signedIn(isAdmin: boolean) {
    mockConvexQuery('users:currentUser', { _id: 'user_1', email: 'staff@example.com', isAdmin });
  }

  beforeEach(() => {
    resetApiRouteMocks();
    restoreConsole = silenceConsoleError();
    vi.stubEnv('ADMIN_API_KEY', ADMIN_KEY);
    vi.stubEnv('CLARITY_EXPORT_TOKEN', CLARITY_TOKEN);
    fetchMock.mockReset().mockImplementation(async () => Response.json(CLARITY_ROWS));
    vi.stubGlobal('fetch', fetchMock);
    rateLimit.mockReset().mockResolvedValue({ allowed: true, remaining: 10 });
    mockConvexMutation('ipRateLimit:checkAndIncrement', rateLimit);
  });

  afterEach(() => {
    restoreConsole();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('forbids a signed-in non-admin without calling Clarity', async () => {
    signedIn(false);

    const response = await GET(clarityRequest());

    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends a wrong admin key through the rate-limited session check', async () => {
    signedIn(false);

    const response = await GET(clarityRequest('', { 'x-admin-key': 'wrong-admin-key-placeholder' }));

    expect(response.status).toBe(403);
    expect(rateLimit).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never accepts an empty admin key when ADMIN_API_KEY is unset', async () => {
    vi.stubEnv('ADMIN_API_KEY', undefined);
    mockUnauthenticatedUser();

    const response = await GET(clarityRequest('', { 'x-admin-key': '' }));

    expect(response.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('proxies an admin session with the export token and at most 3 days', async () => {
    signedIn(true);

    const response = await GET(clarityRequest('?days=30&d1=Device'));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(CLARITY_ROWS);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const params = new URL(url).searchParams;
    expect(params.get('numOfDays')).toBe('3');
    expect(params.get('dimension1')).toBe('Device');
    expect(init.headers).toMatchObject({ Authorization: `Bearer ${CLARITY_TOKEN}` });
  });

  it('serves the correct admin key without a session or the rate limiter', async () => {
    mockUnauthenticatedUser();

    const response = await GET(clarityRequest('', { 'x-admin-key': ADMIN_KEY }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(CLARITY_ROWS);
    expect(rateLimit).not.toHaveBeenCalled();
  });

  it('answers 500 without calling Clarity when the export token is not configured', async () => {
    vi.stubEnv('CLARITY_EXPORT_TOKEN', undefined);

    const response = await GET(clarityRequest('', { 'x-admin-key': ADMIN_KEY }));

    expect(response.status).toBe(500);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

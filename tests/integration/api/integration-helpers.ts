/**
 * Integration test helpers that run the REAL middleware stack
 * (withAuth → withEntitlement → withRateLimit) instead of mocking it away.
 *
 * What we mock: only the external boundaries — the helpers that construct
 * Convex HTTP clients (`getAuthedConvexClient`, `getConvexClient`).
 * Everything between the HTTP request and those boundaries (the full
 * withAuth/withEntitlement/withRateLimit chain) is the actual code that
 * ships to production.
 *
 * Usage:
 *   // At module top level, BEFORE any imports that pull in the middleware:
 *   setupIntegrationMocks();
 *
 *   // In a test:
 *   mockAuthenticatedUser({ email: 'a@b.com' });
 *   const res = await POST(makeJsonRequest('...', {...}));
 */
import { vi } from 'vitest';
import { NextRequest } from 'next/server';
import { getFunctionName } from 'convex/server';

// Module-scoped mock state. These are mutable across tests within a file;
// call resetIntegrationMocks() in beforeEach to clear per-test state.
// Vitest runs each test file in its own fork with isolate=true (the default),
// so this state does NOT leak across test files.
const mocks = vi.hoisted(() => ({
  convexQueries: new Map<string, unknown | ((args: unknown) => unknown)>(),
  convexMutations: new Map<string, (args: unknown) => Promise<unknown> | unknown>(),
  convexActions: new Map<string, (args: unknown) => Promise<unknown> | unknown>(),
  defaultQuery: vi.fn().mockResolvedValue(null),
  defaultMutation: vi.fn().mockResolvedValue(undefined),
  defaultAction: vi.fn().mockResolvedValue(undefined),
  authenticated: true,
  /** Bearer tokens Convex would accept; any other token is refused with its 401 body. */
  validBearerTokens: new Set<string>(),
  bearerTokensUsed: [] as string[],
  cookieClientRequests: 0,
}));

/** What ConvexHttpClient throws when Convex refuses a request's JWT (HTTP 401 body). */
function convexAuthRejection(): Error {
  return new Error(
    JSON.stringify({
      code: 'Unauthenticated',
      message:
        "Could not verify OIDC token claim. Check that the token signature is valid and the token hasn't expired.",
    }),
  );
}

function buildRejectingConvexClient() {
  const reject = async () => {
    throw convexAuthRejection();
  };
  return { setAuth() {}, query: reject, mutation: reject, action: reject };
}

function buildFakeConvexClient() {
  return {
    setAuth(_token: string) {
      /* noop */
    },
    async query(apiRef: unknown, args?: unknown) {
      const key = resolveApiKey(apiRef);
      if (mocks.convexQueries.has(key)) {
        const value = mocks.convexQueries.get(key);
        return typeof value === 'function' ? (value as (a: unknown) => unknown)(args) : value;
      }
      return mocks.defaultQuery(key, args);
    },
    async mutation(apiRef: unknown, args?: unknown) {
      const key = resolveApiKey(apiRef);
      if (mocks.convexMutations.has(key)) {
        return mocks.convexMutations.get(key)!(args);
      }
      return mocks.defaultMutation(key, args);
    },
    async action(apiRef: unknown, args?: unknown) {
      const key = resolveApiKey(apiRef);
      if (mocks.convexActions.has(key)) {
        return mocks.convexActions.get(key)!(args);
      }
      return mocks.defaultAction(key, args);
    },
  };
}

vi.mock('@/lib/server/convex-auth-client', () => ({
  async getAuthedConvexClient() {
    mocks.cookieClientRequests += 1;
    return mocks.authenticated ? buildFakeConvexClient() : null;
  },
  getBearerConvexClient(token: string) {
    mocks.bearerTokensUsed.push(token);
    return mocks.validBearerTokens.has(token) ? buildFakeConvexClient() : buildRejectingConvexClient();
  },
}));

vi.mock('@/lib/convex-client', () => ({
  getConvexClient: () => buildFakeConvexClient(),
}));

/**
 * Set the environment required by modules loaded after this helper.
 * The client mocks above are top-level because Vitest hoists vi.mock calls.
 */
export function setupIntegrationMocks(): void {
  // Force env var so any code that reads it during module init doesn't throw
  process.env.NEXT_PUBLIC_CONVEX_URL = 'https://test.convex.cloud';
}

/** Convert a Convex function reference (or string) to a stable routing key. */
function resolveApiKey(apiRef: unknown): string {
  if (typeof apiRef === 'string') return apiRef;
  try {
    return getFunctionName(apiRef as Parameters<typeof getFunctionName>[0]);
  } catch {
    return String(apiRef);
  }
}

// ===== Scenario builders =====

export interface AuthenticatedUserOptions {
  email?: string;
  userId?: string;
  /** Entitlements returned by `api.billing.getMyEntitlements`. Default: sonnet/active/unlimited. */
  entitlements?: {
    planCode?: string;
    modelTier?: 'haiku' | 'sonnet';
    status?: string;
    remainingByFeature?: Partial<Record<string, number | null>> | null;
  };
  /** Default: true. Set false to simulate IP rate limiter rejection. */
  rateLimitAllowed?: boolean;
}

export interface AuthenticatedContext {
  email: string;
  userId: string;
  entitlements: NonNullable<AuthenticatedUserOptions['entitlements']>;
}

/**
 * Authenticate a user and configure entitlements + rate limit for the next test.
 */
export function mockAuthenticatedUser(opts: AuthenticatedUserOptions = {}): AuthenticatedContext {
  const email = opts.email ?? 'alice@example.com';
  const userId = opts.userId ?? 'user_test_123';

  mocks.authenticated = true;

  // withAuth calls: api.users.currentUser → returns { email, _id, ... }
  mocks.convexQueries.set('users:currentUser', { email, _id: userId, name: 'Test User' });

  // withEntitlement calls: api.billing.getMyEntitlements
  const entitlements = {
    planCode: opts.entitlements?.planCode ?? 'pro_3m_150',
    modelTier: (opts.entitlements?.modelTier ?? 'sonnet') as 'haiku' | 'sonnet',
    status: opts.entitlements?.status ?? 'active',
    remainingByFeature: opts.entitlements?.remainingByFeature ?? null,
  };
  mocks.convexQueries.set('billing:getMyEntitlements', entitlements);

  // withRateLimit calls: api.ipRateLimit.checkAndIncrement
  const allowed = opts.rateLimitAllowed ?? true;
  mocks.convexMutations.set('ipRateLimit:checkAndIncrement', async () => ({
    allowed,
    remaining: allowed ? 10 : 0,
  }));

  return { email, userId, entitlements };
}

/** Simulate an unauthenticated request (no token). */
export function mockUnauthenticatedUser(): void {
  mocks.authenticated = false;
}

/**
 * Make Convex accept `token` as a Bearer JWT for the scenario user (set up with
 * mockAuthenticatedUser). The cookie stays unauthenticated, so a passing
 * request proves the token was used.
 */
export function mockBearerToken(token: string): void {
  mocks.validBearerTokens.add(token);
  mocks.authenticated = false;
}

/** Which Bearer tokens reached Convex, and how often the cookie client was built. */
export function authBoundaryCalls(): { bearerTokens: string[]; cookieClientRequests: number } {
  return { bearerTokens: [...mocks.bearerTokensUsed], cookieClientRequests: mocks.cookieClientRequests };
}

/** Register an ad-hoc Convex query response by its function path (e.g. "aiJobs:create"). */
export function mockConvexQuery(path: string, value: unknown | ((args: unknown) => unknown)): void {
  mocks.convexQueries.set(path, value);
}

/** Register an ad-hoc Convex mutation handler by its function path. */
export function mockConvexMutation(path: string, handler: (args: unknown) => Promise<unknown> | unknown): void {
  mocks.convexMutations.set(path, handler);
}

/** Clear all per-test state. Call in beforeEach. */
export function resetIntegrationMocks(): void {
  mocks.convexQueries.clear();
  mocks.convexMutations.clear();
  mocks.convexActions.clear();
  mocks.authenticated = true;
  mocks.validBearerTokens.clear();
  mocks.bearerTokensUsed.length = 0;
  mocks.cookieClientRequests = 0;
  mocks.defaultMutation.mockReset();
  mocks.defaultMutation.mockResolvedValue(undefined);
  mocks.defaultQuery.mockReset();
  mocks.defaultQuery.mockResolvedValue(null);
  mocks.defaultAction.mockReset();
  mocks.defaultAction.mockResolvedValue(undefined);
}

export function makeJsonRequest(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  });
}

/** A desktop browser user agent, so bot filters on public endpoints let the request through. */
export const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/128.0 Safari/537.36';

/** JSON POST with a user agent; a string body is sent raw so tests can post malformed JSON. */
export function makeBrowserRequest(url: string, body: unknown, userAgent = BROWSER_UA): NextRequest {
  return new NextRequest(url, {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'user-agent': userAgent },
  });
}

export function silenceConsoleError(): () => void {
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
  return () => spy.mockRestore();
}

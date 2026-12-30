// @vitest-environment node
/**
 * Regression tests for the withAuth/withEntitlement/withRateLimit middleware
 * stack. Before this file existed, all integration tests mocked these
 * middlewares away — meaning an auth bypass bug or an entitlement check
 * regression would ship silently with green CI.
 *
 * These tests hit the real middleware via a real route (salary-insights) and
 * verify the HTTP response changes when the underlying scenario changes.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { setupApiRouteMocks, resetApiRouteMocks, makeJsonRequest, silenceConsoleError } from './helpers';
import {
  mockAuthenticatedUser,
  mockUnauthenticatedUser,
  mockConvexMutation,
  mockConvexQuery,
} from './integration-helpers';

setupApiRouteMocks();

// Stub the AI param builder the route uses (the middleware runs before it).
vi.mock('@/lib/ai/features/salary/params', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  buildSalaryJobParams: vi.fn().mockReturnValue({
    systemPrompt: 'sys',
    userMessage: JSON.stringify([{ type: 'text', text: 'u' }]),
    toolDefinition: JSON.stringify({ name: 'submit_salary_analysis', input_schema: {} }),
    toolChoiceType: 'tool',
    toolChoiceName: 'submit_salary_analysis',
    maxTokens: 4096,
    temperature: 0.5,
  }),
}));

import { POST } from '@/app/api/salary-insights/route';

const URL = 'http://localhost/api/salary-insights';
const validBody = {
  role: 'Senior Software Engineer',
  location: 'Madrid',
  yearsExperience: 8,
  level: 'senior',
  workMode: 'hybrid',
};

describe('middleware stack: real behavior', () => {
  let restoreConsole: () => void;
  beforeEach(() => {
    resetApiRouteMocks();
    restoreConsole = silenceConsoleError();
  });

  describe('withAuth', () => {
    it('returns 401 when the user is not authenticated', async () => {
      mockUnauthenticatedUser();
      const res = await POST(makeJsonRequest(URL, validBody));
      expect(res.status).toBe(401);
      restoreConsole();
    });

    it('returns 200 when the user is authenticated', async () => {
      mockAuthenticatedUser();
      const res = await POST(makeJsonRequest(URL, validBody));
      expect(res.status).toBe(200);
      restoreConsole();
    });
  });

  describe('withRateLimit', () => {
    it('returns 429 when the rate limiter denies the request', async () => {
      mockAuthenticatedUser({ rateLimitAllowed: false });
      const res = await POST(makeJsonRequest(URL, validBody));
      expect(res.status).toBe(429);
      restoreConsole();
    });

    it('returns 503 when the rate limit check throws', async () => {
      mockAuthenticatedUser();
      mockConvexMutation('ipRateLimit:checkAndIncrement', async () => {
        throw new Error('Convex unavailable');
      });
      const res = await POST(makeJsonRequest(URL, validBody));
      expect(res.status).toBe(503);
      restoreConsole();
    });
  });

  describe('withEntitlement', () => {
    it('returns 403 when the user has exhausted their salary quota', async () => {
      // The salary route wraps with withEntitlement('salary', ...). A user
      // with remainingByFeature.salary = 0 must be blocked.
      mockAuthenticatedUser({
        entitlements: { remainingByFeature: { salary: 0 } },
      });
      const res = await POST(makeJsonRequest(URL, validBody));
      expect(res.status).toBe(403);
      restoreConsole();
    });

    it('allows the request when the user has salary quota remaining', async () => {
      mockAuthenticatedUser({
        entitlements: { remainingByFeature: { salary: 5 } },
      });
      const res = await POST(makeJsonRequest(URL, validBody));
      expect(res.status).toBe(200);
      restoreConsole();
    });

    it('allows the request when remainingByFeature is null (unlimited)', async () => {
      mockAuthenticatedUser({
        entitlements: { remainingByFeature: null },
      });
      const res = await POST(makeJsonRequest(URL, validBody));
      expect(res.status).toBe(200);
      restoreConsole();
    });

    it('returns 503 when the entitlement query throws', async () => {
      // When Convex is down, we fail closed, not open.
      mockAuthenticatedUser();
      mockConvexQuery('billing:getMyEntitlements', () => {
        throw new Error('Convex down');
      });
      const res = await POST(makeJsonRequest(URL, validBody));
      expect(res.status).toBe(503);
      restoreConsole();
    });
  });
});

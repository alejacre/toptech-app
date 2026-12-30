// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { z } from 'zod';
import type { UserEntitlements } from '@/lib/types';
import type { AuthContext } from '@/lib/api/with-auth';
import type { AiJobParams } from '@/lib/ai/features/job-params';

const enqueueAiJob = vi.fn(async () => 'job_1');
vi.mock('@/lib/api/enqueue-ai-job', () => ({ enqueueAiJob }));

const { createAiJobRoute } = await import('@/lib/api/create-ai-job-route');

function createEntitlements(overrides: Partial<UserEntitlements['remainingByFeature']> = {}): UserEntitlements {
  return {
    isAuthenticated: true,
    planCode: 'free',
    status: 'none',
    modelTier: 'haiku',
    canUsePremium: false,
    featureLimit: 1,
    usageWindow: 'lifetime',
    remainingByFeature: {
      cvRoast: 1,
      salary: 1,
      linkedin: 0,
      mockInterview: 0,
      coverLetter: 0,
      resumeBuilder: 0,
      jobFit: 2,
      selfMapping: 1,
      ...overrides,
    },
  };
}

function createMockAuth(queryResult: UserEntitlements | Error): AuthContext {
  return {
    email: 'test@example.com',
    userId: 'user_1' as AuthContext['userId'],
    convex: {
      query:
        queryResult instanceof Error ? vi.fn().mockRejectedValue(queryResult) : vi.fn().mockResolvedValue(queryResult),
    } as unknown as AuthContext['convex'],
  };
}

const loadContext = vi.fn(async (auth: AuthContext) => ({ entitlements: auth.entitlements }));

/** A route on the cvRoast feature; a `prepaid: true` body stands for a request an earlier job paid. */
const handler = createAiJobRoute({
  jobType: 'cvRoast',
  schema: z.object({ prepaid: z.boolean().optional() }),
  entitlement: { feature: 'cvRoast', prepaid: (data) => data.prepaid === true },
  jobErrorMessage: 'Error',
  loadContext,
  buildJobParams: () => ({}) as AiJobParams,
});

function post(body: Record<string, unknown> = {}): NextRequest {
  return new NextRequest('http://localhost/api/roast-cv', { method: 'POST', body: JSON.stringify(body) });
}

describe('createAiJobRoute entitlement check', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('answers 503 and queues nothing when the plan cannot be read', async () => {
    const response = await handler(post(), createMockAuth(new Error('Convex down')));

    expect(response.status).toBe(503);
    expect((await response.json()).success).toBe(false);
    expect(enqueueAiJob).not.toHaveBeenCalled();
  });

  it.each([0, -1])('answers 403 with the plan-limit code when %i uses are left', async (remaining) => {
    const response = await handler(post(), createMockAuth(createEntitlements({ cvRoast: remaining })));

    expect(response.status).toBe(403);
    // Clients branch on the stable code; the Spanish text stays for older clients.
    expect(await response.json()).toEqual({
      success: false,
      code: 'plan_limit',
      error: 'Esta herramienta no está disponible en tu plan actual.',
    });
    expect(enqueueAiJob).not.toHaveBeenCalled();
  });

  it.each([5, null])('queues the job when %s uses are left, with the entitlements it read', async (remaining) => {
    const entitlements = createEntitlements({ cvRoast: remaining });

    const response = await handler(post(), createMockAuth(entitlements));

    expect(await response.json()).toEqual({ success: true, jobId: 'job_1' });
    expect(loadContext).toHaveBeenCalledWith(expect.objectContaining({ entitlements }), {});
    expect(enqueueAiJob).toHaveBeenCalledOnce();
  });

  it('lets a prepaid request through with no use left', async () => {
    const auth = createMockAuth(createEntitlements({ cvRoast: 0 }));

    expect((await handler(post({ prepaid: true }), auth)).status).toBe(200);
    expect((await handler(post(), auth)).status).toBe(403);
  });
});

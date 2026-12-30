// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setupApiRouteMocks, resetApiRouteMocks, makeJsonRequest, silenceConsoleError } from './helpers';
import { mockConvexMutation } from './integration-helpers';

setupApiRouteMocks();

const { mockBuildOnboardingFollowUpJobParams } = vi.hoisted(() => ({
  mockBuildOnboardingFollowUpJobParams: vi.fn(),
}));

vi.mock('@/lib/ai/features/onboarding/params', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  buildOnboardingFollowUpJobParams: mockBuildOnboardingFollowUpJobParams,
}));

import { POST } from '@/app/api/onboarding/follow-up/route';

const URL = 'http://localhost:3000/api/onboarding/follow-up';

const makeReq = (body: unknown) => makeJsonRequest(URL, body);

const validResponse = 'Soy ingeniero de software con 5 anos de experiencia en startups';

describe('POST /api/onboarding/follow-up', () => {
  let restore: () => void;

  beforeEach(() => {
    resetApiRouteMocks();
    restore = silenceConsoleError();
    mockBuildOnboardingFollowUpJobParams.mockReturnValue({
      systemPrompt: 'test',
      userMessage: JSON.stringify([{ type: 'text', text: 'test' }]),
      toolDefinition: JSON.stringify({ name: 'follow_up', input_schema: {} }),
      toolChoiceType: 'tool',
      toolChoiceName: 'follow_up',
      maxTokens: 2048,
      temperature: 0.5,
    });
  });

  afterEach(() => restore());

  it('returns 400 for response < 30 chars', async () => {
    const res = await POST(makeReq({ initialResponse: 'too short' }));
    expect(res.status).toBe(400);
  });

  it('returns 400 for response > 5000 chars', async () => {
    const res = await POST(makeReq({ initialResponse: 'x'.repeat(5001) }));
    expect(res.status).toBe(400);
  });

  it('returns success with jobId', async () => {
    const res = await POST(makeReq({ initialResponse: validResponse }));
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.jobId).toBe('fake_job_id_123');
  });

  it('forwards the UI locale to the prompt builder', async () => {
    const res = await POST(makeReq({ initialResponse: validResponse, locale: 'en' }));
    expect(res.status).toBe(200);
    expect(mockBuildOnboardingFollowUpJobParams).toHaveBeenCalledWith(expect.objectContaining({ locale: 'en' }));
  });
  describe('hourly budget shared with the user MCP tool', () => {
    function recordBuckets(denyKey?: string) {
      const buckets: Array<{ ip: string; endpoint: string }> = [];
      mockConvexMutation('ipRateLimit:checkAndIncrement', async (args) => {
        const { ip, endpoint } = args as { ip: string; endpoint: string };
        buckets.push({ ip, endpoint });
        return { allowed: ip !== denyKey, remaining: 1 };
      });
      return buckets;
    }

    it('counts the request per IP and per signed-in user on this route', async () => {
      const buckets = recordBuckets();
      const res = await POST(makeReq({ initialResponse: validResponse }));
      expect(res.status).toBe(200);
      expect(buckets).toContainEqual({ ip: 'user:user_test_123', endpoint: '/api/onboarding/follow-up' });
      expect(buckets.filter((bucket) => bucket.ip !== 'user:user_test_123')).toHaveLength(1);
    });

    it('refuses with 429 before creating the job when the user bucket is spent', async () => {
      recordBuckets('user:user_test_123');
      const created = vi.fn(async () => 'fake_job_id_123');
      mockConvexMutation('aiJobs:create', created);
      const res = await POST(makeReq({ initialResponse: validResponse }));
      expect(res.status).toBe(429);
      expect(created).not.toHaveBeenCalled();
    });
  });
});

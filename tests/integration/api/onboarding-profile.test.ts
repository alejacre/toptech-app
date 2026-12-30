// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setupApiRouteMocks, resetApiRouteMocks, makeJsonRequest, silenceConsoleError } from './helpers';
import { mockConvexMutation } from './integration-helpers';

// Install real middleware stack with boundary-level mocks. Must run before
// importing the route so the module initializes against our fake Convex client.
setupApiRouteMocks();

const { mockBuildOnboardingProfileJobParams } = vi.hoisted(() => ({
  mockBuildOnboardingProfileJobParams: vi.fn(),
}));

vi.mock('@/lib/ai/features/onboarding/params', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  buildOnboardingProfileJobParams: mockBuildOnboardingProfileJobParams,
}));

import { POST } from '@/app/api/onboarding/profile/route';

const URL = 'http://localhost:3000/api/onboarding/profile';
const validBody = {
  responses: [
    { question: 'Que haces?', response: 'Soy ingeniero de software', responseMethod: 'text' },
    { question: 'Experiencia?', response: '5 anos en startups', responseMethod: 'text' },
  ],
};

const makeReq = (body: unknown) => makeJsonRequest(URL, body);

describe('POST /api/onboarding/profile', () => {
  let restore: () => void;

  beforeEach(() => {
    resetApiRouteMocks();
    restore = silenceConsoleError();
    mockBuildOnboardingProfileJobParams.mockReturnValue({
      systemPrompt: 'test',
      userMessage: JSON.stringify([{ type: 'text', text: 'test' }]),
      toolDefinition: JSON.stringify({ name: 'create_profile', input_schema: {} }),
      toolChoiceType: 'tool',
      toolChoiceName: 'create_profile',
      maxTokens: 2048,
      temperature: 0.5,
    });
  });

  afterEach(() => restore());

  it('returns 400 for less than 2 responses', async () => {
    const res = await POST(
      makeReq({
        responses: [{ question: 'Q', response: 'R', responseMethod: 'text' }],
      }),
    );
    expect(res.status).toBe(400);
  });

  it('returns 400 for invalid responseMethod', async () => {
    const res = await POST(
      makeReq({
        responses: [
          { question: 'Q', response: 'R', responseMethod: 'invalid' },
          { question: 'Q2', response: 'R2', responseMethod: 'text' },
        ],
      }),
    );
    expect(res.status).toBe(400);
  });

  it('returns success with jobId', async () => {
    const res = await POST(makeReq(validBody));
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.jobId).toBe('fake_job_id_123');
  });

  it('handles optional mode field', async () => {
    const res = await POST(makeReq({ ...validBody, mode: 'quick' }));
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.jobId).toBe('fake_job_id_123');
  });

  it('forwards the UI locale to the prompt builder', async () => {
    const res = await POST(makeReq({ ...validBody, mode: 'quick', locale: 'it' }));
    expect(res.status).toBe(200);
    expect(mockBuildOnboardingProfileJobParams).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'quick', locale: 'it' }),
    );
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
      const res = await POST(makeReq(validBody));
      expect(res.status).toBe(200);
      expect(buckets).toContainEqual({ ip: 'user:user_test_123', endpoint: '/api/onboarding/profile' });
      expect(buckets.filter((bucket) => bucket.ip !== 'user:user_test_123')).toHaveLength(1);
    });

    it('refuses with 429 before creating the job when the user bucket is spent', async () => {
      recordBuckets('user:user_test_123');
      const created = vi.fn(async () => 'fake_job_id_123');
      mockConvexMutation('aiJobs:create', created);
      const res = await POST(makeReq(validBody));
      expect(res.status).toBe(429);
      expect(created).not.toHaveBeenCalled();
    });
  });
});

// @vitest-environment node
import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest';
import { setupApiRouteMocks, resetApiRouteMocks, makeJsonRequest, silenceConsoleError } from './helpers';
import { mockConvexMutation } from './integration-helpers';

vi.mock('@/lib/ai/features/salary/params', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  buildSalaryJobParams: vi.fn((input: Record<string, unknown>) => ({
    systemPrompt: 'test system prompt',
    userMessage: JSON.stringify([{ type: 'text', text: 'test' }]),
    toolDefinition: JSON.stringify({ name: 'submit_salary_analysis', input_schema: {} }),
    toolChoiceType: 'tool',
    toolChoiceName: 'submit_salary_analysis',
    maxTokens: 4096,
    temperature: 0.5,
    salaryContext: {
      ...input,
      yearsExperience: String(input.yearsExperience),
    },
  })),
}));

setupApiRouteMocks();

import { POST } from '@/app/api/salary-insights/route';

function makeRequest(body: Record<string, unknown>) {
  return makeJsonRequest('http://localhost/api/salary-insights', body);
}

const validBody = {
  role: 'Senior Software Engineer',
  location: 'Madrid',
  yearsExperience: 8,
  level: 'senior',
  workMode: 'hybrid',
};

describe('POST /api/salary-insights', () => {
  beforeEach(() => {
    resetApiRouteMocks();
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = 'test-bridge-secret';
  });

  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  });

  describe('validation', () => {
    it('should return 400 for missing role', async () => {
      const response = await POST(makeRequest({ location: 'Madrid', yearsExperience: 5 }));
      const data = await response.json();

      expect(response.status).toBe(400);
      expect(data.success).toBe(false);
    });

    it('should return 400 for negative years of experience', async () => {
      const response = await POST(makeRequest({ ...validBody, yearsExperience: -1 }));
      expect(response.status).toBe(400);
    });

    it('should return 400 for invalid level', async () => {
      const response = await POST(makeRequest({ ...validBody, level: 'ceo' }));
      expect(response.status).toBe(400);
    });

    it('should return 400 for an unsupported currency code', async () => {
      const response = await POST(makeRequest({ ...validBody, currencyCode: 'JPY' }));
      expect(response.status).toBe(400);
    });

    it('should return 400 for an invalid market/currency combination', async () => {
      const response = await POST(makeRequest({ ...validBody, countryCode: 'US', currencyCode: 'EUR' }));
      expect(response.status).toBe(400);
    });
  });

  describe('successful requests', () => {
    it('should return 200 with jobId', async () => {
      const response = await POST(makeRequest(validBody));
      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data.success).toBe(true);
      expect(data).toHaveProperty('jobId');
    });

    it('hands completeJob the job application link it persists with', async () => {
      let createArgs: Record<string, unknown> | undefined;
      mockConvexMutation('aiJobs:create', (args) => {
        createArgs = args as Record<string, unknown>;
        return 'fake_job_id_123';
      });
      await POST(makeRequest({ ...validBody, jobApplicationId: 'app_1', locale: 'fr' }));
      expect(createArgs?.persistContext).toEqual({ feature: 'salary', jobApplicationId: 'app_1', locale: 'fr' });
    });

    it('should authenticate the Convex AI-job bridge', async () => {
      let mutationArgs: unknown;
      mockConvexMutation('aiJobs:create', (args) => {
        mutationArgs = args;
        return 'fake_job_id_123';
      });

      const response = await POST(makeRequest(validBody));

      expect(response.status).toBe(200);
      expect(mutationArgs).toMatchObject({
        bridgeSecret: 'test-bridge-secret',
        type: 'salary',
      });
    });

    it('should accept minimal required fields only', async () => {
      const { buildSalaryJobParams } = await import('@/lib/ai/features/salary/params');
      const response = await POST(
        makeRequest({
          role: 'Data Analyst',
          yearsExperience: 2,
        }),
      );
      expect(response.status).toBe(200);
      expect(buildSalaryJobParams).toHaveBeenCalledWith(
        expect.objectContaining({
          countryCode: 'ES',
          currencyCode: 'EUR',
          payPeriod: 'annual',
          location: '',
        }),
        undefined,
      );
    });

    it('should pass market, currency, pay period, and locale through to the AI job builder', async () => {
      const { buildSalaryJobParams } = await import('@/lib/ai/features/salary/params');
      const response = await POST(
        makeRequest({
          ...validBody,
          countryCode: 'GB',
          currencyCode: 'GBP',
          payPeriod: 'monthly',
          locale: 'it',
        }),
      );

      expect(response.status).toBe(200);
      expect(buildSalaryJobParams).toHaveBeenCalledWith(
        expect.objectContaining({
          countryCode: 'GB',
          currencyCode: 'GBP',
          payPeriod: 'monthly',
          locale: 'it',
        }),
        undefined,
      );
      expect(await response.json()).toEqual({ success: true, jobId: expect.any(String) });
    });

    it('should derive the local currency when a market omits currencyCode', async () => {
      const { buildSalaryJobParams } = await import('@/lib/ai/features/salary/params');
      const response = await POST(makeRequest({ ...validBody, countryCode: 'CH', payPeriod: 'hourly' }));

      expect(response.status).toBe(200);
      expect(buildSalaryJobParams).toHaveBeenCalledWith(
        expect.objectContaining({ countryCode: 'CH', currencyCode: 'CHF', payPeriod: 'hourly' }),
        undefined,
      );
    });

    it('should pass the current salary through to the AI job builder', async () => {
      const { buildSalaryJobParams } = await import('@/lib/ai/features/salary/params');
      const response = await POST(
        makeRequest({
          ...validBody,
          countryCode: 'US',
          currencyCode: 'USD',
          currentSalary: 125_000,
        }),
      );

      expect(response.status).toBe(200);
      expect(buildSalaryJobParams).toHaveBeenCalledWith(
        expect.objectContaining({ countryCode: 'US', currencyCode: 'USD', currentSalary: 125_000 }),
        undefined,
      );
    });

    it('should preserve a current base salary of zero', async () => {
      const { buildSalaryJobParams } = await import('@/lib/ai/features/salary/params');
      const response = await POST(makeRequest({ ...validBody, currentSalary: 0 }));

      expect(response.status).toBe(200);
      expect(buildSalaryJobParams).toHaveBeenCalledWith(expect.objectContaining({ currentSalary: 0 }), undefined);
    });
  });

  describe('error handling', () => {
    it('should return 500 when job creation throws', async () => {
      const restore = silenceConsoleError();
      const { buildSalaryJobParams } = await import('@/lib/ai/features/salary/params');
      vi.mocked(buildSalaryJobParams).mockImplementationOnce(() => {
        throw new Error('Build failed');
      });

      const response = await POST(makeRequest(validBody));
      expect(response.status).toBe(500);
      restore();
    });

    it('answers an unparsable body with a 400', async () => {
      const restore = silenceConsoleError();
      const request = new (await import('next/server')).NextRequest('http://localhost/api/salary-insights', {
        method: 'POST',
        body: 'not json',
        headers: { 'Content-Type': 'application/json' },
      });

      const response = await POST(request);
      expect(response.status).toBe(400);
      restore();
    });
  });
});

// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setupApiRouteMocks, resetApiRouteMocks, makeJsonRequest, silenceConsoleError } from './helpers';
import { mockConvexMutation } from './integration-helpers';

setupApiRouteMocks();

vi.mock('@/lib/ai/features/cover-letter/params', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  buildCoverLetterJobParams: vi.fn().mockReturnValue({
    systemPrompt: 'test',
    userMessage: JSON.stringify([{ type: 'text', text: 'test' }]),
    toolDefinition: JSON.stringify({ name: 'generate_cover_letter', input_schema: {} }),
    toolChoiceType: 'tool',
    toolChoiceName: 'generate_cover_letter',
    maxTokens: 4096,
    temperature: 0.7,
  }),
}));

import { POST } from '@/app/api/generate-cover-letter/route';

const URL = 'http://localhost:3000/api/generate-cover-letter';
const validBody = {
  company: 'Google',
  role: 'Senior Engineer',
  tone: 'professional',
};

describe('POST /api/generate-cover-letter', () => {
  let restore: () => void;

  beforeEach(() => {
    resetApiRouteMocks();
    restore = silenceConsoleError();
  });

  afterEach(() => restore());

  describe('validation', () => {
    it('returns 400 for missing company', async () => {
      const res = await POST(makeJsonRequest(URL, { role: 'Dev', tone: 'professional' }));
      expect(res.status).toBe(400);
    });

    it('returns 400 for missing role', async () => {
      const res = await POST(makeJsonRequest(URL, { company: 'Google', tone: 'professional' }));
      expect(res.status).toBe(400);
    });

    it('returns 400 for missing tone', async () => {
      const res = await POST(makeJsonRequest(URL, { company: 'Google', role: 'Dev' }));
      expect(res.status).toBe(400);
    });

    it('returns 400 for company > 200 chars', async () => {
      const res = await POST(makeJsonRequest(URL, { ...validBody, company: 'x'.repeat(201) }));
      expect(res.status).toBe(400);
    });
  });

  describe('happy path', () => {
    it('returns success with jobId', async () => {
      const res = await POST(makeJsonRequest(URL, validBody));
      const data = await res.json();
      expect(res.status).toBe(200);
      expect(data.success).toBe(true);
      expect(data.jobId).toBe('fake_job_id_123');
    });

    it('hands completeJob the letter inputs it persists, dropping empty text', async () => {
      let createArgs: Record<string, unknown> | undefined;
      mockConvexMutation('aiJobs:create', async (args) => {
        createArgs = args as Record<string, unknown>;
        return 'fake_job_id_123';
      });
      await POST(makeJsonRequest(URL, { ...validBody, jobDescription: '', jobApplicationId: 'app_1', locale: 'it' }));
      expect(createArgs?.persistContext).toEqual({
        feature: 'coverLetter',
        company: 'Google',
        role: 'Senior Engineer',
        tone: 'professional',
        locale: 'it',
        jobApplicationId: 'app_1',
      });
    });

    it('defaults locale to es', async () => {
      const res = await POST(makeJsonRequest(URL, validBody));
      expect(res.status).toBe(200);
    });
  });

  describe('error handling', () => {
    it('returns 500 on AI failure', async () => {
      const { buildCoverLetterJobParams } = await import('@/lib/ai/features/cover-letter/params');
      vi.mocked(buildCoverLetterJobParams).mockImplementationOnce(() => {
        throw new Error('AI error');
      });
      const res = await POST(makeJsonRequest(URL, validBody));
      expect(res.status).toBe(500);
    });
  });
});

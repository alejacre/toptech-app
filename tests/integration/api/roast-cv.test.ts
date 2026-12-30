import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { setupApiRouteMocks, resetApiRouteMocks, silenceConsoleError } from './helpers';
import { mockAuthenticatedUser, mockConvexMutation } from './integration-helpers';
import { buildCVRoastJobParams } from '@/lib/ai/features/cv-roast/params';
import { ConvexError } from 'convex/values';

setupApiRouteMocks();

vi.mock('@/lib/ai/features/cv-roast/params', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  buildCVRoastJobParams: vi.fn().mockReturnValue({
    systemPrompt: 'test system prompt',
    userMessage: '[]',
    toolDefinition: '{"name":"submit_cv_analysis","description":"test","input_schema":{"type":"object"}}',
  }),
}));

vi.mock('@/lib/ai/utils/debug-save', () => ({
  saveDebugResponse: vi.fn().mockResolvedValue(undefined),
}));

import { POST } from '@/app/api/roast-cv/route';

const mockJobId = 'mock-job-id-123';

function makeRequest(body: Record<string, unknown> | string) {
  return new NextRequest('http://localhost/api/roast-cv', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('POST /api/roast-cv', () => {
  let restoreConsole: () => void;

  beforeEach(() => {
    resetApiRouteMocks();
    mockConvexMutation('aiJobs:create', async () => mockJobId);
    // The route logs validation failures via console.error — silence those
    // so the test output isn't cluttered with expected errors.
    restoreConsole = silenceConsoleError();
  });

  afterEach(() => {
    restoreConsole();
  });

  describe('validation', () => {
    it('should return 400 for missing cvContent', async () => {
      const response = await POST(makeRequest({}));
      const data = await response.json();
      expect(response.status).toBe(400);
      expect(data.success).toBe(false);
    });

    it('should return 400 for empty content', async () => {
      const response = await POST(makeRequest({ cvContent: '' }));
      const data = await response.json();
      expect(response.status).toBe(400);
      expect(data.success).toBe(false);
      expect(data.error).toContain('requerido');
    });

    it('should return 400 for invalid brutality level', async () => {
      const response = await POST(
        makeRequest({
          cvContent: 'A'.repeat(150),
          brutalityLevel: 'extreme',
        }),
      );
      const data = await response.json();
      expect(response.status).toBe(400);
      expect(data.success).toBe(false);
    });
  });

  describe('successful requests', () => {
    it('should return jobId for valid request', async () => {
      const response = await POST(
        makeRequest({
          cvContent: 'A'.repeat(150),
          brutalityLevel: 'brutal',
        }),
      );
      const data = await response.json();
      expect(response.status).toBe(200);
      expect(data.success).toBe(true);
      expect(data.jobId).toBe(mockJobId);
    });

    it('hands completeJob the fields it persists the roast with', async () => {
      let createArgs: Record<string, unknown> | undefined;
      mockConvexMutation('aiJobs:create', async (args) => {
        createArgs = args as Record<string, unknown>;
        return mockJobId;
      });
      await POST(
        makeRequest({
          cvContent: 'A'.repeat(150),
          brutalityLevel: 'savage',
          targetRole: 'Data Engineer',
          company: 'Acme',
          jobApplicationId: 'app_1',
          locale: 'it',
        }),
      );
      expect(createArgs?.persistContext).toEqual({
        feature: 'cvRoast',
        cvContent: 'A'.repeat(150),
        brutalityLevel: 'savage',
        targetRole: 'Data Engineer',
        company: 'Acme',
        jobApplicationId: 'app_1',
        locale: 'it',
      });
    });

    it('should accept all valid brutality levels', async () => {
      const levels = ['gentle', 'honest', 'brutal', 'savage'];
      for (const level of levels) {
        const response = await POST(
          makeRequest({
            cvContent: 'A'.repeat(150),
            brutalityLevel: level,
          }),
        );
        expect(response.status).toBe(200);
      }
    });
  });

  describe('CV page image', () => {
    // A DOCX rendered to a 1.12 MiB JPEG rode inline in
    // `userMessage` and `aiJobs.create` threw "Value is too large (> 1 MiB)".
    // The image must go to Convex Storage and reach the job as a storage id.
    const uploads: Array<{ url: string; type: string | undefined }> = [];
    const createArgs: unknown[] = [];

    beforeEach(() => {
      uploads.length = 0;
      createArgs.length = 0;
      mockConvexMutation('cvRoasts:generateUploadUrl', async () => 'https://storage.example.com/upload');
      mockConvexMutation('aiJobs:create', async (args) => {
        createArgs.push(args);
        return mockJobId;
      });
      global.fetch = vi.fn(async (url: string, init?: RequestInit) => {
        uploads.push({ url, type: (init?.headers as Record<string, string>)?.['Content-Type'] });
        return { ok: true, json: async () => ({ storageId: 'storage_roast_1' }) };
      }) as unknown as typeof fetch;
      vi.mocked(buildCVRoastJobParams).mockClear();
    });

    it('treats an image with no CV text as a scan and does not persist the placeholder', async () => {
      await POST(
        makeRequest({
          cvContent: '[SCANNED_PDF]',
          isScannedPdf: true,
          brutalityLevel: 'brutal',
          cvImage: { base64: Buffer.from('jpeg-bytes').toString('base64'), mediaType: 'image/jpeg', totalPages: 1 },
        }),
      );
      expect((createArgs[0] as { persistContext?: unknown })?.persistContext).toMatchObject({
        feature: 'cvRoast',
        cvContent: '',
      });
    });

    it('stores the image and passes its storage id instead of inlining it', async () => {
      const response = await POST(
        makeRequest({
          cvContent: 'A'.repeat(150),
          brutalityLevel: 'brutal',
          cvImage: { base64: Buffer.from('jpeg-bytes').toString('base64'), mediaType: 'image/jpeg', totalPages: 2 },
        }),
      );
      expect(response.status).toBe(200);
      expect(uploads).toEqual([{ url: 'https://storage.example.com/upload', type: 'image/jpeg' }]);
      expect(createArgs[0]).toMatchObject({ type: 'cvRoast', imageStorageIds: ['storage_roast_1'] });
      expect(vi.mocked(buildCVRoastJobParams).mock.calls[0][0]).toMatchObject({
        inlineImage: false,
        cvImage: expect.objectContaining({ totalPages: 2 }),
      });
    });

    it('passes the user model tier so the builder picks the prompt variant', async () => {
      mockAuthenticatedUser({ entitlements: { modelTier: 'haiku' } });
      await POST(makeRequest({ cvContent: 'A'.repeat(150), brutalityLevel: 'brutal' }));
      expect(vi.mocked(buildCVRoastJobParams).mock.calls[0][0]).toMatchObject({ modelTier: 'haiku' });

      vi.mocked(buildCVRoastJobParams).mockClear();
      mockAuthenticatedUser({ entitlements: { modelTier: 'sonnet' } });
      await POST(makeRequest({ cvContent: 'B'.repeat(150), brutalityLevel: 'brutal' }));
      expect(vi.mocked(buildCVRoastJobParams).mock.calls[0][0]).toMatchObject({ modelTier: 'sonnet' });
    });

    it('does not touch storage when no image was sent', async () => {
      const response = await POST(makeRequest({ cvContent: 'A'.repeat(150), brutalityLevel: 'brutal' }));
      expect(response.status).toBe(200);
      expect(uploads).toEqual([]);
      expect(createArgs[0]).not.toHaveProperty('imageStorageIds');
    });
  });

  describe('error handling', () => {
    it('answers an unparsable body with a 400', async () => {
      const response = await POST(makeRequest('invalid json'));
      expect(response.status).toBe(400);
    });
  });
  describe('AI usage refusals', () => {
    it.each([
      [
        'AI_FAILED_JOB_CAP',
        'en',
        "You've had too many failed attempts in the last 24 hours. Try again tomorrow, or write to us if the problem continues.",
      ],
      [
        'AI_USAGE_CEILING',
        'fr',
        "Tu as atteint la limite interne d'utilisation de cet outil. Écris-nous si tu as besoin de plus.",
      ],
      [
        'AI_USAGE_CEILING',
        'es',
        'Has alcanzado el límite interno de uso de esta herramienta. Escríbenos si necesitas más.',
      ],
    ])('answers %s with 429 and the copy in the request locale (%s)', async (code, locale, copy) => {
      mockConvexMutation('aiJobs:create', async () => {
        throw new ConvexError(code);
      });

      const response = await POST(makeRequest({ cvContent: 'A'.repeat(150), brutalityLevel: 'brutal', locale }));

      expect(response.status).toBe(429);
      expect(await response.json()).toEqual({ success: false, code, error: copy });
    });
  });
});

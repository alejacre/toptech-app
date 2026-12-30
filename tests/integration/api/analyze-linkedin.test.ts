import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setupApiRouteMocks, resetApiRouteMocks, silenceConsoleError } from './helpers';
import { mockConvexMutation, mockConvexQuery } from './integration-helpers';
import { buildMultipartRequest } from './multipart-helper';

// Install real middleware stack with boundary-level mocks
setupApiRouteMocks();

// Stub the AI param builders — the route calls them after validation passes.
const { mockBuildProfile, mockBuildScreenshot } = vi.hoisted(() => ({
  mockBuildProfile: vi.fn(),
  mockBuildScreenshot: vi.fn(),
}));

vi.mock('@/lib/ai/features/linkedin/params', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  buildLinkedInProfileJobParams: mockBuildProfile,
  buildLinkedInScreenshotJobParams: mockBuildScreenshot,
}));

import { POST } from '@/app/api/analyze-linkedin/route';

const ROUTE = 'http://localhost:3000/api/analyze-linkedin';

// Minimal 1x1 PNG (base64) for screenshot tests
const ONE_PX_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

const originalFetch = global.fetch;

describe('POST /api/analyze-linkedin', () => {
  beforeEach(() => {
    resetApiRouteMocks();

    // Register mutation responses this route expects.
    mockConvexMutation('aiJobs:create', async () => 'job_linkedin_123');
    mockConvexMutation('aiJobs:enqueue', async () => 'job_linkedin_123');
    mockConvexMutation('files:generateUploadUrl', async () => 'https://storage.example.com/upload');
    // Profile context lookup — returns nothing by default.
    mockConvexQuery('users:getProfileContext', null);

    mockBuildProfile.mockReturnValue({
      systemPrompt: 'sp',
      userMessage: '[]',
      toolDefinition: '{}',
    });
    mockBuildScreenshot.mockReturnValue({
      systemPrompt: 'sp',
      userMessage: '[]',
      toolDefinition: '{}',
    });

    // Stub global fetch used by uploadImageToStorage (it POSTs image bytes to
    // the URL returned by files.generateUploadUrl).
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ storageId: 'storage_123' }),
    }) as unknown as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  describe('PDF mode', () => {
    it('rejects pdfContent < 50 chars', async () => {
      const res = await POST(
        await buildMultipartRequest(ROUTE, {
          uploadMode: 'pdf',
          targetRole: 'Software Engineer',
          privacyConsent: 'true',
          pdfContent: 'short',
        }),
      );
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.success).toBe(false);
      expect(data.errorKey).toBe('personalBrand.pdfTooShort');
    });

    it('rejects pdfContent > 50000 chars', async () => {
      const res = await POST(
        await buildMultipartRequest(ROUTE, {
          uploadMode: 'pdf',
          targetRole: 'Software Engineer',
          privacyConsent: 'true',
          pdfContent: 'A'.repeat(50001),
        }),
      );
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.errorKey).toBe('personalBrand.pdfTooLong');
    });

    it('returns jobId for valid pdfContent', async () => {
      let createArgs: Record<string, unknown> | undefined;
      mockConvexMutation('aiJobs:create', async (args) => {
        createArgs = args as Record<string, unknown>;
        return 'job_linkedin_123';
      });
      const res = await POST(
        await buildMultipartRequest(ROUTE, {
          uploadMode: 'pdf',
          targetRole: 'Software Engineer',
          privacyConsent: 'true',
          pdfContent: 'A'.repeat(500),
        }),
      );
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.jobId).toBe('job_linkedin_123');
      expect(mockBuildProfile).toHaveBeenCalled();
      // completeJob persists the review from this context: the page no longer saves.
      expect(createArgs?.persistContext).toEqual({
        feature: 'linkedin',
        targetRole: 'Software Engineer',
        hasImages: false,
        profileText: 'A'.repeat(500),
        locale: 'es',
      });
    });

    it('uploads the screenshot to storage instead of inlining it on the job row', async () => {
      let createArgs: Record<string, unknown> | undefined;
      mockConvexMutation('aiJobs:create', async (args) => {
        createArgs = args as Record<string, unknown>;
        return 'job_linkedin_123';
      });
      const res = await POST(
        await buildMultipartRequest(ROUTE, {
          uploadMode: 'pdf',
          targetRole: 'Software Engineer',
          privacyConsent: 'true',
          pdfContent: 'A'.repeat(500),
          screenshotFile: {
            content: Uint8Array.from(atob(ONE_PX_PNG_BASE64), (c) => c.charCodeAt(0)),
            filename: 'profile.png',
            contentType: 'image/png',
          },
        }),
      );
      expect(res.status).toBe(200);
      expect(global.fetch).toHaveBeenCalledTimes(1);
      expect(createArgs?.imageStorageIds).toEqual(['storage_123']);
      expect(mockBuildProfile).toHaveBeenCalledWith(expect.objectContaining({ hasScreenshot: true }));
      expect(mockBuildProfile.mock.calls[0][0]).not.toHaveProperty('screenshot');
      expect(createArgs?.persistContext).toMatchObject({ hasImages: true });
    });

    it('stores a screenshot MIME type with parameters as its bare form', async () => {
      const res = await POST(
        await buildMultipartRequest(ROUTE, {
          uploadMode: 'pdf',
          targetRole: 'Software Engineer',
          privacyConsent: 'true',
          pdfContent: 'A'.repeat(500),
          screenshotFile: {
            content: Uint8Array.from(atob(ONE_PX_PNG_BASE64), (c) => c.charCodeAt(0)),
            filename: 'profile.png',
            contentType: 'image/PNG; charset=binary',
          },
        }),
      );
      expect(res.status).toBe(200);
      const [, init] = vi.mocked(global.fetch).mock.calls[0];
      expect((init?.headers as Record<string, string>)['Content-Type']).toBe('image/png');
    });

    it('rejects a screenshot above the 4 MB body budget before uploading it', async () => {
      const res = await POST(
        await buildMultipartRequest(ROUTE, {
          uploadMode: 'pdf',
          targetRole: 'Software Engineer',
          privacyConsent: 'true',
          pdfContent: 'A'.repeat(500),
          screenshotFile: {
            content: new Uint8Array(4 * 1024 * 1024 + 1),
            filename: 'profile.png',
            contentType: 'image/png',
          },
        }),
      );
      expect(res.status).toBe(400);
      expect((await res.json()).errorKey).toBe('personalBrand.imageTooLarge');
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('ignores screenshotFile when not provided (no attachment)', async () => {
      // Attachment validation is exercised at runtime in Node — jsdom's
      // Request can't parse a File part reliably. We cover the happy path
      // without an attachment and leave attachment validation to e2e.
      const res = await POST(
        await buildMultipartRequest(ROUTE, {
          uploadMode: 'pdf',
          targetRole: 'Software Engineer',
          privacyConsent: 'true',
          pdfContent: 'A'.repeat(500),
        }),
      );
      expect(res.status).toBe(200);
    });
  });

  describe('Screenshots mode', () => {
    it('rejects fewer than 2 screenshots', async () => {
      const screenshots = [{ base64: ONE_PX_PNG_BASE64, mediaType: 'image/png' }];
      const res = await POST(
        await buildMultipartRequest(ROUTE, {
          uploadMode: 'screenshots',
          targetRole: 'Data Scientist',
          privacyConsent: 'true',
          profileScreenshots: JSON.stringify(screenshots),
        }),
      );
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.errorKey).toBe('personalBrand.tooFewScreenshots');
    });

    it('rejects more than 6 screenshots', async () => {
      const screenshots = Array.from({ length: 7 }, () => ({
        base64: ONE_PX_PNG_BASE64,
        mediaType: 'image/png',
      }));
      const res = await POST(
        await buildMultipartRequest(ROUTE, {
          uploadMode: 'screenshots',
          targetRole: 'Data Scientist',
          privacyConsent: 'true',
          profileScreenshots: JSON.stringify(screenshots),
        }),
      );
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.errorKey).toBe('personalBrand.tooManyScreenshots');
    });

    it('returns jobId for valid screenshots request', async () => {
      let createArgs: Record<string, unknown> | undefined;
      mockConvexMutation('aiJobs:create', async (args) => {
        createArgs = args as Record<string, unknown>;
        return 'job_linkedin_123';
      });
      const screenshots = Array.from({ length: 3 }, () => ({
        base64: ONE_PX_PNG_BASE64,
        mediaType: 'image/png',
      }));
      const res = await POST(
        await buildMultipartRequest(ROUTE, {
          uploadMode: 'screenshots',
          targetRole: 'Data Scientist',
          privacyConsent: 'true',
          profileScreenshots: JSON.stringify(screenshots),
        }),
      );
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.success).toBe(true);
      expect(data.jobId).toBe('job_linkedin_123');
      expect(mockBuildScreenshot).toHaveBeenCalled();
      // Each screenshot is POSTed to the storage upload URL
      expect(global.fetch).toHaveBeenCalledTimes(3);
      expect(createArgs?.persistContext).toEqual({
        feature: 'linkedin',
        targetRole: 'Data Scientist',
        hasImages: true,
        locale: 'es',
      });
    });

    it('returns 400 for malformed profileScreenshots JSON', async () => {
      const res = await POST(
        await buildMultipartRequest(ROUTE, {
          uploadMode: 'screenshots',
          targetRole: 'Data Scientist',
          privacyConsent: 'true',
          profileScreenshots: '{not json',
        }),
      );
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.errorKey).toBe('personalBrand.invalidMode');
    });
  });

  describe('common validation', () => {
    it('rejects missing consent', async () => {
      const res = await POST(
        await buildMultipartRequest(ROUTE, {
          uploadMode: 'pdf',
          targetRole: 'Software Engineer',
          privacyConsent: 'false',
          pdfContent: 'A'.repeat(500),
        }),
      );
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.errorKey).toBe('personalBrand.consentRequired');
    });

    it('rejects missing targetRole', async () => {
      const res = await POST(
        await buildMultipartRequest(ROUTE, {
          uploadMode: 'pdf',
          targetRole: '',
          privacyConsent: 'true',
          pdfContent: 'A'.repeat(500),
        }),
      );
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.errorKey).toBe('personalBrand.targetRoleRequired');
    });

    it('returns 500 when AI param builder throws', async () => {
      const restore = silenceConsoleError();
      mockBuildProfile.mockImplementation(() => {
        throw new Error('boom');
      });
      const res = await POST(
        await buildMultipartRequest(ROUTE, {
          uploadMode: 'pdf',
          targetRole: 'Software Engineer',
          privacyConsent: 'true',
          pdfContent: 'A'.repeat(500),
        }),
      );
      restore();
      expect(res.status).toBe(500);
    });
  });
});

// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import { silenceConsoleError, makeJsonRequest } from './helpers';

const { mockBuildExtractJobParams, mockMutation, mockUserBudget } = vi.hoisted(() => ({
  mockBuildExtractJobParams: vi.fn(),
  mockMutation: vi.fn(),
  mockUserBudget: vi.fn(),
}));

type AuthHandler = (req: NextRequest, auth: { userId: string }) => Promise<Response>;
vi.mock('@/lib/api/with-rate-limit', () => ({
  withRateLimit: (handler: (req: NextRequest) => Promise<Response>) => handler,
  // The per-user bucket the extract_job_posting MCP tool shares: a spent one stops the route.
  withUserRateLimit: (handler: AuthHandler) => async (req: NextRequest, auth: { userId: string }) =>
    (await mockUserBudget(auth.userId, req.nextUrl.pathname)) ?? handler(req, auth),
}));

vi.mock('@/lib/api/with-auth', () => ({
  withAuth: (handler: (req: NextRequest, auth: unknown) => Promise<Response>) => (req: NextRequest) =>
    handler(req, {
      email: 'alice@example.com',
      userId: 'user_1',
      convex: {
        mutation: mockMutation,
        query: vi.fn().mockResolvedValue(null),
      },
    }),
}));

vi.mock('@/lib/ai/features/extract-job', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  buildExtractJobParams: mockBuildExtractJobParams,
}));

// DNS layer of the SSRF guard: public by default, one test flips it.
const { mockAssertPublic } = vi.hoisted(() => ({ mockAssertPublic: vi.fn(async () => undefined) }));
vi.mock('@/lib/server/public-address', async (importOriginal) => ({
  isSafeUrl: (await importOriginal<typeof import('@/lib/server/public-address')>()).isSafeUrl,
  assertResolvesToPublicAddress: mockAssertPublic,
  UnsafeHostError: class UnsafeHostError extends Error {},
}));

import { POST } from '@/app/api/extract-job/route';

const URL = 'http://localhost:3000/api/extract-job';

describe('POST /api/extract-job', () => {
  let restore: () => void;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = 'test-bridge-secret';
    mockMutation.mockResolvedValue('fake_job_id_123');
    mockUserBudget.mockResolvedValue(null);
    mockAssertPublic.mockReset();
    mockAssertPublic.mockResolvedValue(undefined);
    restore = silenceConsoleError();
    mockBuildExtractJobParams.mockReturnValue({
      systemPrompt: 'test',
      userMessage: JSON.stringify([{ type: 'text', text: 'test' }]),
      toolDefinition: JSON.stringify({ name: 'extract_job_data', input_schema: {} }),
      toolChoiceType: 'any',
      maxTokens: 2048,
      temperature: 0.5,
    });
  });

  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    restore();
  });

  describe('validation', () => {
    it('returns 400 for missing url and text', async () => {
      const res = await POST(makeJsonRequest(URL, {}));
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain('url or text');
    });

    it('returns 400 (not 500) for a body with the wrong types', async () => {
      const res = await POST(makeJsonRequest(URL, { text: 5 }));
      expect(res.status).toBe(400);
      expect(mockMutation).not.toHaveBeenCalled();
      const res2 = await POST(makeJsonRequest(URL, { url: 'not a url' }));
      expect(res2.status).toBe(400);
    });

    it('returns 400 for invalid JSON body', async () => {
      const req = new NextRequest(URL, {
        method: 'POST',
        body: 'not json',
        headers: { 'Content-Type': 'application/json' },
      });
      const res = await POST(req);
      expect(res.status).toBe(400);
    });

    it('returns 400 for unsafe URL (http)', async () => {
      const res = await POST(makeJsonRequest(URL, { url: 'http://example.com' }));
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error).toContain('no permitida');
    });

    it('returns 400 for private IP URL', async () => {
      const res = await POST(makeJsonRequest(URL, { url: 'https://10.0.0.1/job' }));
      expect(res.status).toBe(400);
    });
  });

  describe('hourly budget shared with the user MCP tool', () => {
    it('stops before reading the posting when the user bucket for /api/extract-job is spent', async () => {
      mockUserBudget.mockResolvedValue(new Response(null, { status: 429 }));
      const res = await POST(makeJsonRequest(URL, { text: 'Senior Engineer at Google in Madrid' }));
      expect(res.status).toBe(429);
      expect(mockUserBudget).toHaveBeenCalledWith('user_1', '/api/extract-job');
      expect(mockMutation).not.toHaveBeenCalled();
    });
  });

  describe('text mode', () => {
    it('returns success with jobId', async () => {
      const res = await POST(makeJsonRequest(URL, { text: 'Senior Engineer at Google in Madrid' }));
      const data = await res.json();
      expect(res.status).toBe(200);
      expect(data.success).toBe(true);
      expect(data.jobId).toBe('fake_job_id_123');
      expect(mockMutation).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          bridgeSecret: 'test-bridge-secret',
          type: 'extractJob',
        }),
      );
    });

    it('calls buildExtractJobParams with truncated content', async () => {
      const longText = 'x'.repeat(15000);
      await POST(makeJsonRequest(URL, { text: longText }));
      const callArgs = mockBuildExtractJobParams.mock.calls[0]?.[0];
      expect(callArgs.content.length).toBeLessThanOrEqual(12000);
    });
  });

  describe('URL mode', () => {
    it('returns 422 when URL fetch fails', async () => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = vi.fn().mockRejectedValue(new Error('Network error'));
      const res = await POST(makeJsonRequest(URL, { url: 'https://example.com/job' }));
      expect(res.status).toBe(422);
      const data = await res.json();
      expect(data.error).toBe('fetch_failed');
      globalThis.fetch = originalFetch;
    });

    it('refuses a public hostname that resolves to a private address (DNS SSRF guard)', async () => {
      const originalFetch = globalThis.fetch;
      const fetchSpy = vi.fn();
      globalThis.fetch = fetchSpy;
      mockAssertPublic.mockRejectedValueOnce(new Error('unsafe_host: metadata.example'));
      const res = await POST(makeJsonRequest(URL, { url: 'https://metadata.example/job' }));
      expect(res.status).toBe(422);
      expect(mockAssertPublic).toHaveBeenCalledWith('metadata.example');
      // Refused before any network request.
      expect(fetchSpy).not.toHaveBeenCalled();
      globalThis.fetch = originalFetch;
    });

    it('refuses to follow a redirect to a private IP (SSRF guard)', async () => {
      const originalFetch = globalThis.fetch;
      // Initial safe URL 302-redirects to the cloud metadata endpoint.
      globalThis.fetch = vi.fn().mockResolvedValue({
        status: 302,
        ok: false,
        headers: {
          get: (h: string) => (h.toLowerCase() === 'location' ? 'https://169.254.169.254/latest/meta-data' : null),
        },
        text: async () => '',
      });
      const res = await POST(makeJsonRequest(URL, { url: 'https://example.com/job' }));
      // The redirect target fails isSafeUrl, so the fetch throws → 422 fetch_failed.
      expect(res.status).toBe(422);
      const data = await res.json();
      expect(data.error).toBe('fetch_failed');
      globalThis.fetch = originalFetch;
    });
    it('extracts the text of an HTML page', async () => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = vi.fn().mockResolvedValue(
        new Response('<html><body><h1>Senior Engineer</h1></body></html>', {
          headers: { 'content-type': 'text/html; charset=utf-8' },
        }),
      );
      const res = await POST(makeJsonRequest(URL, { url: 'https://example.com/job' }));
      expect(res.status).toBe(200);
      expect(mockBuildExtractJobParams.mock.calls[0][0].content).toContain('Senior Engineer');
      globalThis.fetch = originalFetch;
    });

    it('refuses a response that is not HTML or plain text', async () => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = vi
        .fn()
        .mockResolvedValue(new Response('%PDF-1.7', { headers: { 'content-type': 'application/pdf' } }));
      const res = await POST(makeJsonRequest(URL, { url: 'https://example.com/job.pdf' }));
      expect(res.status).toBe(422);
      expect(mockMutation).not.toHaveBeenCalled();
      globalThis.fetch = originalFetch;
    });

    it('stops reading a body larger than 2 MB instead of buffering it', async () => {
      const originalFetch = globalThis.fetch;
      const chunk = new Uint8Array(256 * 1024).fill(0x61);
      let pulled = 0;
      const endless = new ReadableStream<Uint8Array>({
        pull(controller) {
          pulled++;
          controller.enqueue(chunk);
        },
      });
      globalThis.fetch = vi.fn().mockResolvedValue(new Response(endless, { headers: { 'content-type': 'text/html' } }));
      const res = await POST(makeJsonRequest(URL, { url: 'https://example.com/huge' }));
      expect(res.status).toBe(422);
      expect(pulled).toBeLessThanOrEqual(12);
      expect(mockMutation).not.toHaveBeenCalled();
      globalThis.fetch = originalFetch;
    });
  });
});

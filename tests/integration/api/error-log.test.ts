// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  setupIntegrationMocks,
  resetIntegrationMocks,
  mockConvexMutation,
  makeJsonRequest,
} from './integration-helpers';

setupIntegrationMocks();

import { POST } from '@/app/api/error-log/route';

const URL = 'http://localhost:3000/api/error-log';
const validBody = { feature: 'cvRoast', errorType: 'api_error', errorMessage: 'boom', phase: 'submission' };

describe('POST /api/error-log', () => {
  const submit = vi.fn(async (_args: unknown) => ({ success: true, errorId: 'err_1' }));

  beforeEach(() => {
    resetIntegrationMocks();
    submit.mockClear();
    mockConvexMutation('ipRateLimit:checkAndIncrement', async () => ({ allowed: true, remaining: 10 }));
    mockConvexMutation('errorLogs:submit', submit);
    vi.stubEnv('STRIPE_WEBHOOK_BRIDGE_SECRET', 'bridge-secret');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('rejects malformed reports', async () => {
    expect((await POST(makeJsonRequest(URL, { feature: 'x' }))).status).toBe(400);
    expect((await POST(new NextRequest(URL, { method: 'POST', body: 'not json' }))).status).toBe(400);
    expect(submit).not.toHaveBeenCalled();
  });

  it('accepts only identifier feature and phase names', async () => {
    for (const name of ['$where', 'café', '__proto__', '?"cvRoast"', 'cv roast', 'a'.repeat(65)]) {
      expect((await POST(makeJsonRequest(URL, { ...validBody, feature: name }))).status).toBe(400);
      expect((await POST(makeJsonRequest(URL, { ...validBody, phase: name }))).status).toBe(400);
    }
    expect(submit).not.toHaveBeenCalled();

    // Names the app reports (FeatureError routes, tool pages, global-error).
    for (const [feature, phase] of [
      ['newsletterConfirm', 'render'],
      ['resumeBuilder', 'resume_document_duplicate'],
      ['global', 'render'],
    ]) {
      expect((await POST(makeJsonRequest(URL, { ...validBody, feature, phase }))).status).toBe(200);
    }
    expect(submit).toHaveBeenCalledTimes(3);
  });

  it('forwards the report through the server bridge and drops email, CV text and CV file', async () => {
    const res = await POST(
      makeJsonRequest(URL, {
        ...validBody,
        email: 'ana@example.com',
        cvFileName: 'Ana_Lopez_CV.pdf',
        cvFileId: 'kg_cv',
        cvContent: 'FULL CV TEXT THAT MUST NOT BE STORED',
        browserInfo: { userAgent: 'ua', platform: 'mac', language: 'es', viewportWidth: 1, viewportHeight: 1 },
        pageUrl: 'https://www.toptech.es/cv-roast',
      }),
    );
    expect(res.status).toBe(200);
    expect(submit).toHaveBeenCalledTimes(1);
    const args = submit.mock.calls[0][0] as Record<string, unknown>;
    expect(args).toMatchObject({
      bridgeSecret: 'bridge-secret',
      feature: 'cvRoast',
      errorMessage: 'boom',
      pageUrl: 'https://www.toptech.es/cv-roast',
    });
    for (const field of ['cvContent', 'email', 'cvFileName', 'cvFileId']) expect(args).not.toHaveProperty(field);
  });

  it('fills browser info from headers when the client sends none', async () => {
    const req = new NextRequest(URL, {
      method: 'POST',
      body: JSON.stringify(validBody),
      headers: {
        'Content-Type': 'application/json',
        'user-agent': 'GlobalErrorUA',
        referer: 'https://www.toptech.es/',
      },
    });
    expect((await POST(req)).status).toBe(200);
    const args = submit.mock.calls[0][0] as { browserInfo: { userAgent: string }; pageUrl: string };
    expect(args.browserInfo.userAgent).toBe('GlobalErrorUA');
    expect(args.pageUrl).toBe('https://www.toptech.es/');
  });

  it.each([
    { from: 'the sent page URL', pageUrl: 'https://www.toptech.es/es/salary?role=CTO&token=tok_1&days=7' },
    { from: 'the Referer of a report without one (global error)', pageUrl: undefined },
  ])('stores $from without role, token or email query parameters', async ({ pageUrl }) => {
    const req = new NextRequest(URL, {
      method: 'POST',
      body: JSON.stringify({ ...validBody, pageUrl }),
      headers: {
        'Content-Type': 'application/json',
        referer: 'https://www.toptech.es/es/unsubscribe?token=tok_1&email=ana%40example.com&days=7',
      },
    });
    expect((await POST(req)).status).toBe(200);
    const args = submit.mock.calls[0][0] as { pageUrl: string };
    expect(args.pageUrl).toBe(
      pageUrl ? 'https://www.toptech.es/es/salary?days=7' : 'https://www.toptech.es/es/unsubscribe?days=7',
    );
  });

  it('accepts but drops reports from crawlers and link-preview fetchers', async () => {
    // The production ChunkLoadError on `/` and the WebSocket failure on `/cookies`
    // both came from indexers, not users; they must not reach the ops table.
    const viaBody = await POST(
      makeJsonRequest(URL, {
        ...validBody,
        browserInfo: {
          userAgent:
            'Mozilla/5.0 (compatible; meta-webindexer/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler))',
          platform: 'unknown',
          language: 'en-US',
          viewportWidth: 0,
          viewportHeight: 0,
        },
      }),
    );
    expect(viaBody.status).toBe(200);
    expect(await viaBody.json()).toEqual({ success: true, skipped: 'crawler' });

    const viaHeader = await POST(
      new NextRequest(URL, {
        method: 'POST',
        body: JSON.stringify(validBody),
        headers: { 'Content-Type': 'application/json', 'user-agent': 'Googlebot/2.1' },
      }),
    );
    expect(viaHeader.status).toBe(200);
    expect(submit).not.toHaveBeenCalled();
  });

  it('returns 500 when persistence fails', async () => {
    submit.mockRejectedValueOnce(new Error('convex down'));
    expect((await POST(makeJsonRequest(URL, validBody))).status).toBe(500);
  });
});

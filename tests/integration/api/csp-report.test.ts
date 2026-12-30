// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { setupIntegrationMocks, resetIntegrationMocks, mockConvexMutation, BROWSER_UA } from './integration-helpers';

setupIntegrationMocks();

import { POST } from '@/app/api/csp-report/route';
import { MAX_REPORTS_PER_REQUEST } from '@/lib/csp-report';

const URL = 'http://localhost:3000/api/csp-report';

function makeReportRequest(body: unknown, contentType: string, userAgent = BROWSER_UA): NextRequest {
  return new NextRequest(URL, {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
    headers: { 'Content-Type': contentType, 'user-agent': userAgent, 'accept-language': 'es-ES,es;q=0.9' },
  });
}

const legacyReport = {
  'csp-report': {
    'document-uri': 'https://www.toptech.es/cv-roast?session=SECRET#frag',
    referrer: 'https://www.google.com/search?q=toptech',
    'violated-directive': 'script-src-elem',
    'effective-directive': 'script-src',
    'original-policy': "default-src 'self'; script-src 'self'",
    disposition: 'report',
    'blocked-uri': 'https://evil.example/x.js?token=abc',
    'line-number': 12,
    'column-number': 4,
    'source-file': 'https://www.toptech.es/_next/static/chunks/app.js?v=1',
    'status-code': 200,
    'script-sample': '',
  },
};

function reportingApiEntry(blocked: string, overrides: { effectiveDirective?: string; sourceFile?: string } = {}) {
  return {
    age: 10,
    type: 'csp-violation',
    url: 'https://www.toptech.es/',
    user_agent: BROWSER_UA,
    body: {
      documentURL: 'https://www.toptech.es/salary?ref=abc',
      referrer: '',
      blockedURL: blocked,
      effectiveDirective: 'connect-src',
      originalPolicy: "default-src 'self'",
      disposition: 'report',
      statusCode: 200,
      sample: '',
      ...overrides,
    },
  };
}

describe('POST /api/csp-report', () => {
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

  it('persists a legacy application/csp-report payload with sanitized URLs', async () => {
    const res = await POST(makeReportRequest(legacyReport, 'application/csp-report'));
    expect(res.status).toBe(204);
    expect(submit).toHaveBeenCalledTimes(1);

    const args = submit.mock.calls[0][0] as Record<string, unknown>;
    expect(args).toMatchObject({
      bridgeSecret: 'bridge-secret',
      feature: 'csp',
      errorType: 'csp_violation',
      phase: 'report',
      errorMessage: 'script-src blocked https://evil.example/x.js',
      pageUrl: 'https://www.toptech.es/cv-roast',
    });
    expect((args.browserInfo as { userAgent: string; language: string }).userAgent).toBe(BROWSER_UA);
    expect((args.browserInfo as { language: string }).language).toBe('es-ES');

    // Compact JSON, allowlisted fields only, no query strings or fragments.
    const stack = JSON.parse(args.errorStack as string);
    expect(stack).toEqual({
      documentUri: 'https://www.toptech.es/cv-roast',
      effectiveDirective: 'script-src',
      blockedUri: 'https://evil.example/x.js',
      disposition: 'report',
      referrer: 'https://www.google.com/search',
      sourceFile: 'https://www.toptech.es/_next/static/chunks/app.js',
      lineNumber: 12,
      columnNumber: 4,
      statusCode: 200,
      sample: '',
    });
    expect(args.errorStack as string).not.toContain('SECRET');
    expect(args.errorStack as string).not.toContain('token=');
    expect(args.errorStack as string).not.toContain('original-policy');
  });

  it('keeps CSP keywords such as inline and eval as the blocked URI', async () => {
    const res = await POST(
      makeReportRequest(
        {
          'csp-report': {
            'document-uri': 'https://www.toptech.es/',
            'violated-directive': "script-src 'self'",
            'blocked-uri': 'inline',
          },
        },
        'application/csp-report',
      ),
    );
    expect(res.status).toBe(204);
    const args = submit.mock.calls[0][0] as Record<string, unknown>;
    // Falls back to the first token of violated-directive when effective-directive is absent.
    expect(args.errorMessage).toBe('script-src blocked inline');
  });

  it('persists every csp-violation entry of a Reporting API batch, ignoring other report types', async () => {
    const batch = [
      reportingApiEntry('https://a.example/one.js?x=1'),
      { type: 'deprecation', url: 'https://www.toptech.es/', body: { id: 'x' } },
      reportingApiEntry('https://b.example/two.js'),
    ];
    const res = await POST(makeReportRequest(batch, 'application/reports+json'));
    expect(res.status).toBe(204);
    expect(submit).toHaveBeenCalledTimes(2);

    const first = submit.mock.calls[0][0] as Record<string, unknown>;
    expect(first).toMatchObject({
      feature: 'csp',
      errorType: 'csp_violation',
      phase: 'report',
      errorMessage: 'connect-src blocked https://a.example/one.js',
      pageUrl: 'https://www.toptech.es/salary',
    });
    expect(first.errorStack as string).not.toContain('ref=abc');
    expect((submit.mock.calls[1][0] as Record<string, unknown>).errorMessage).toBe(
      'connect-src blocked https://b.example/two.js',
    );
  });

  it(`caps a Reporting API batch at ${MAX_REPORTS_PER_REQUEST} persisted reports`, async () => {
    const batch = Array.from({ length: MAX_REPORTS_PER_REQUEST + 5 }, (_, i) =>
      reportingApiEntry(`https://x.example/${i}.js`),
    );
    const res = await POST(makeReportRequest(batch, 'application/reports+json'));
    expect(res.status).toBe(204);
    expect(submit).toHaveBeenCalledTimes(MAX_REPORTS_PER_REQUEST);
  });

  it('rejects malformed payloads with 400 and never persists them', async () => {
    const cases: unknown[] = [
      'not json',
      { feature: 'csp' },
      { 'csp-report': 'string' },
      { 'csp-report': { 'blocked-uri': 'x'.repeat(2001) } },
      [{ type: 'csp-violation', body: 'nope' }],
      [{ nope: true }],
      42,
    ];
    for (const body of cases) {
      const res = await POST(makeReportRequest(body, 'application/csp-report'));
      expect(res.status, JSON.stringify(body).slice(0, 40)).toBe(400);
    }
    expect(submit).not.toHaveBeenCalled();
  });

  it('accepts but drops reports from crawler user agents', async () => {
    const res = await POST(makeReportRequest(legacyReport, 'application/csp-report', 'Googlebot/2.1'));
    expect(res.status).toBe(204);
    expect(submit).not.toHaveBeenCalled();
  });

  it('drops font-src violations in both report formats and keeps the rest', async () => {
    // Every TOPTECH font is self-hosted, so only injected code triggers them.
    const font = 'https://fonts.gstatic.com/s/intertight/v9/a.woff2';
    const batch = [
      reportingApiEntry(font, { effectiveDirective: 'font-src' }),
      reportingApiEntry('https://a.example/one.js'),
    ];
    expect((await POST(makeReportRequest(batch, 'application/reports+json'))).status).toBe(204);
    const legacy = {
      'csp-report': {
        'document-uri': 'https://www.toptech.es/',
        'violated-directive': "font-src 'self'",
        'blocked-uri': font,
      },
    };
    expect((await POST(makeReportRequest(legacy, 'application/csp-report'))).status).toBe(204);

    expect(submit).toHaveBeenCalledTimes(1);
    expect((submit.mock.calls[0][0] as Record<string, unknown>).errorMessage).toBe(
      'connect-src blocked https://a.example/one.js',
    );
  });

  it('drops violations raised by browser extensions', async () => {
    const sources = [
      'chrome-extension',
      'chrome-extension://abc/content.js',
      'moz-extension://abc/content.js',
      'safari-web-extension://x/y.js',
      'webkit-masked-url://hidden/',
    ];
    for (const sourceFile of sources) {
      const entry = reportingApiEntry('https://tracker.example/x.js', { sourceFile });
      expect((await POST(makeReportRequest([entry], 'application/reports+json'))).status).toBe(204);
    }
    expect(submit).not.toHaveBeenCalled();
  });

  it('stores host-less blocked URIs as their scheme only', async () => {
    const entry = reportingApiEntry('data:image/png;base64,AAAA');
    expect((await POST(makeReportRequest([entry], 'application/reports+json'))).status).toBe(204);
    expect((submit.mock.calls[0][0] as Record<string, unknown>).errorMessage).toBe('connect-src blocked data:');
  });

  it('returns 429 when the IP rate limit is exhausted', async () => {
    mockConvexMutation('ipRateLimit:checkAndIncrement', async () => ({ allowed: false, remaining: 0 }));
    const res = await POST(makeReportRequest(legacyReport, 'application/csp-report'));
    expect(res.status).toBe(429);
    expect(submit).not.toHaveBeenCalled();
  });

  it('still answers 204 without details when persistence fails', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    submit.mockRejectedValueOnce(new Error('convex down'));
    const res = await POST(makeReportRequest(legacyReport, 'application/csp-report'));
    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });
});

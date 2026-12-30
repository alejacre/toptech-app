// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { ALL_PDF_REQUESTS, PDF_REQUESTS } from '../../helpers/pdf-fixtures';
import {
  makeJsonRequest,
  mockAuthenticatedUser,
  mockConvexMutation,
  mockConvexQuery,
  mockUnauthenticatedUser,
  resetIntegrationMocks,
  setupIntegrationMocks,
} from './integration-helpers';
import { PDF_REQUEST_MAX_BYTES } from '@/lib/pdf/request';

setupIntegrationMocks();

const renderPdfToBuffer = vi.hoisted(() => vi.fn());
const reservePdfRender = vi.fn();
const releasePdfRender = vi.fn();

vi.mock('server-only', () => ({}));
vi.mock('@/lib/pdf/renderer', () => ({ renderPdfToBuffer }));

import { POST } from '@/app/api/pdf/route';

const URL = 'http://localhost/api/pdf';
const PDF_BYTES = Buffer.from('%PDF-server-test');

function mockEffectiveEntitlements({
  planCode = 'pro_3m_150',
  blocked = false,
  rateLimitAllowed = true,
}: {
  planCode?: string;
  blocked?: boolean;
  rateLimitAllowed?: boolean;
} = {}): void {
  mockAuthenticatedUser({ rateLimitAllowed });
  mockConvexQuery('billing:getMyEntitlements', {
    isAuthenticated: true,
    planCode,
    blocked,
  });
}

function expectSecurityHeaders(response: Response): void {
  expect(response.headers.get('cache-control')).toContain('no-store');
  expect(response.headers.get('x-content-type-options')).toBe('nosniff');
}

describe('POST /api/pdf', () => {
  beforeEach(() => {
    resetIntegrationMocks();
    renderPdfToBuffer.mockReset();
    renderPdfToBuffer.mockResolvedValue(PDF_BYTES);
    reservePdfRender.mockReset();
    reservePdfRender.mockResolvedValue({
      status: 'reserved',
      reservationId: 'pdf_reservation_1',
      expiresAt: Date.now() + 120_000,
    });
    releasePdfRender.mockReset();
    releasePdfRender.mockResolvedValue(null);
    mockConvexMutation('aiUsageReservations:reservePdfRender', reservePdfRender);
    mockConvexMutation('aiUsageReservations:releasePdfRender', releasePdfRender);
  });

  it('rejects an unauthenticated request before rendering', async () => {
    mockEffectiveEntitlements();
    mockUnauthenticatedUser();

    const response = await POST(makeJsonRequest(URL, PDF_REQUESTS.coverLetter));

    expect(response.status).toBe(401);
    expect(renderPdfToBuffer).not.toHaveBeenCalled();
    expectSecurityHeaders(response);
  });

  it('rejects a free or expired effective plan server-side', async () => {
    mockEffectiveEntitlements({ planCode: 'free' });

    const response = await POST(makeJsonRequest(URL, PDF_REQUESTS.cvRoast));

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ success: false, errorCode: 'upgradeRequired' });
    expect(renderPdfToBuffer).not.toHaveBeenCalled();
  });

  it('rejects a blocked user even when the effective plan is paid', async () => {
    mockEffectiveEntitlements({ planCode: 'elite_6m_1500', blocked: true });

    const response = await POST(makeJsonRequest(URL, PDF_REQUESTS.salary));

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ success: false, errorCode: 'blocked' });
    expect(renderPdfToBuffer).not.toHaveBeenCalled();
  });

  it.each([
    ['paid subscription', 'pro_3m_150'],
    ['effective admin/tester entitlement', 'elite_6m_1500'],
  ])('allows a %s returned by the server entitlement query', async (_label, planCode) => {
    mockEffectiveEntitlements({ planCode });

    const response = await POST(makeJsonRequest(URL, PDF_REQUESTS.coverLetter));

    expect(response.status).toBe(200);
    expect(renderPdfToBuffer).toHaveBeenCalledOnce();
    expect(reservePdfRender).toHaveBeenCalledOnce();
    expect(releasePdfRender).toHaveBeenCalledWith({ reservationId: 'pdf_reservation_1' });
  });

  it('fails closed when the entitlement lookup fails', async () => {
    mockEffectiveEntitlements();
    mockConvexQuery('billing:getMyEntitlements', () => {
      throw new Error('Convex unavailable');
    });

    const response = await POST(makeJsonRequest(URL, PDF_REQUESTS.coverLetter));

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ success: false, errorCode: 'entitlementUnavailable' });
    expect(renderPdfToBuffer).not.toHaveBeenCalled();
  });

  it('uses the existing fail-closed rate limiter', async () => {
    mockEffectiveEntitlements({ rateLimitAllowed: false });

    const response = await POST(makeJsonRequest(URL, PDF_REQUESTS.coverLetter));

    expect(response.status).toBe(429);
    expect(renderPdfToBuffer).not.toHaveBeenCalled();
    expectSecurityHeaders(response);
  });

  it('returns the stable render-limit code and never renders when user concurrency or hourly quota denies', async () => {
    mockEffectiveEntitlements();
    reservePdfRender.mockResolvedValue({ status: 'denied', retryAt: Date.now() + 60_000 });

    const response = await POST(makeJsonRequest(URL, PDF_REQUESTS.coverLetter));

    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ success: false, errorCode: 'renderLimitReached' });
    expect(renderPdfToBuffer).not.toHaveBeenCalled();
    expect(releasePdfRender).not.toHaveBeenCalled();
  });

  it('fails closed before rendering when the per-user reservation service errors', async () => {
    mockEffectiveEntitlements();
    reservePdfRender.mockRejectedValue(new Error('reservation unavailable'));

    const response = await POST(makeJsonRequest(URL, PDF_REQUESTS.coverLetter));

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ success: false, errorCode: 'serviceUnavailable' });
    expect(renderPdfToBuffer).not.toHaveBeenCalled();
    expect(releasePdfRender).not.toHaveBeenCalled();
  });

  it.each(ALL_PDF_REQUESTS.map((request) => [request.kind, request] as const))(
    'validates and sends %s to the server renderer',
    async (_kind, request) => {
      mockEffectiveEntitlements();

      const response = await POST(makeJsonRequest(URL, request));

      expect(response.status).toBe(200);
      expect(renderPdfToBuffer).toHaveBeenCalledWith(request);
      expect(Buffer.from(await response.arrayBuffer())).toEqual(PDF_BYTES);
    },
  );

  it('rejects malformed JSON and unsupported kinds', async () => {
    mockEffectiveEntitlements();
    const malformed = new NextRequest(URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"kind":',
    });
    const unsupported = makeJsonRequest(URL, { kind: 'jobTracker', filename: 'report', payload: {} });

    const malformedResponse = await POST(malformed);
    const unsupportedResponse = await POST(unsupported);

    expect(malformedResponse.status).toBe(400);
    expect(await malformedResponse.json()).toEqual({ success: false, errorCode: 'invalidPayload' });
    expect(unsupportedResponse.status).toBe(400);
    expect(await unsupportedResponse.json()).toEqual({ success: false, errorCode: 'unsupportedKind' });
    expect(renderPdfToBuffer).not.toHaveBeenCalled();
    expect(reservePdfRender).not.toHaveBeenCalled();
  });

  it('rejects missing JSON content type and nested fields above their bounds', async () => {
    mockEffectiveEntitlements();
    const wrongContentType = new NextRequest(URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(PDF_REQUESTS.coverLetter),
    });
    const overlong = structuredClone(PDF_REQUESTS.coverLetter);
    overlong.payload.result.letter = 'x'.repeat(32_001);

    const contentTypeResponse = await POST(wrongContentType);
    const overlongResponse = await POST(makeJsonRequest(URL, overlong));

    expect(contentTypeResponse.status).toBe(415);
    expect(overlongResponse.status).toBe(400);
    expect(renderPdfToBuffer).not.toHaveBeenCalled();
  });

  it('rejects an advertised body above the byte cap without reading it', async () => {
    mockEffectiveEntitlements();
    const request = new NextRequest(URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(PDF_REQUEST_MAX_BYTES + 1),
      },
      body: '{}',
    });

    const response = await POST(request);

    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ success: false, errorCode: 'payloadTooLarge' });
    expect(renderPdfToBuffer).not.toHaveBeenCalled();
  });

  it('enforces the byte cap while streaming when Content-Length is absent', async () => {
    mockEffectiveEntitlements();
    const request = new NextRequest(URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'x'.repeat(PDF_REQUEST_MAX_BYTES + 1),
    });
    expect(request.headers.get('content-length')).toBeNull();

    const response = await POST(request);

    expect(response.status).toBe(413);
    expect(renderPdfToBuffer).not.toHaveBeenCalled();
  });

  it('returns a PDF with no-store, nosniff, and a sanitized attachment filename', async () => {
    mockEffectiveEntitlements();
    const request = structuredClone(PDF_REQUESTS.coverLetter);
    request.filename = '../../résumé\r\nX-Evil: yes.pdf';

    const response = await POST(makeJsonRequest(URL, request));

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/pdf');
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="resume-X-Evil-yes.pdf"');
    expect(response.headers.get('content-disposition')).not.toMatch(/[\r\n/\\]/);
    expect(response.headers.get('content-length')).toBe(String(PDF_BYTES.byteLength));
    expectSecurityHeaders(response);
  });

  it('does not log or return sensitive career data when rendering fails', async () => {
    mockEffectiveEntitlements();
    const sensitiveValue = 'PRIVATE_CAREER_DATA_123';
    const request = structuredClone(PDF_REQUESTS.coverLetter);
    request.payload.result.letter = sensitiveValue;
    renderPdfToBuffer.mockRejectedValue(new Error(`renderer failed for ${sensitiveValue}`));
    const quietSpies = [
      vi.spyOn(console, 'log').mockImplementation(() => {}),
      vi.spyOn(console, 'info').mockImplementation(() => {}),
      vi.spyOn(console, 'warn').mockImplementation(() => {}),
    ];
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const response = await POST(makeJsonRequest(URL, request));
    const responseBody = await response.text();

    expect(response.status).toBe(500);
    expect(responseBody).toBe('{"success":false,"errorCode":"generationFailed"}');
    expect(responseBody).not.toContain(sensitiveValue);
    for (const spy of quietSpies) expect(spy).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith('[pdf] generation failed', {
      category: 'unknown',
      errorCode: null,
      errorName: 'Error',
      stackFrame: expect.stringContaining('pdf.test.ts'),
    });
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain(sensitiveValue);
    expect(releasePdfRender).toHaveBeenCalledWith({ reservationId: 'pdf_reservation_1' });
    expectSecurityHeaders(response);
  });
});

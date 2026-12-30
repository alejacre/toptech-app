// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { ALL_PDF_REQUESTS, PDF_REQUESTS } from '../../../helpers/pdf-fixtures';

vi.mock('server-only', () => ({}));

import { validatePdfRenderRequest } from '@/lib/pdf/validation';

describe('validatePdfRenderRequest', () => {
  it.each(ALL_PDF_REQUESTS.map((request) => [request.kind, request] as const))(
    'accepts and preserves the bounded %s descriptor',
    (_kind, request) => {
      expect(validatePdfRenderRequest(request)).toEqual({ success: true, data: request });
    },
  );

  it('strips AI metadata that is not used by a PDF template', () => {
    const request = structuredClone(PDF_REQUESTS.cvRoast) as unknown as Record<string, unknown>;
    const payload = request.payload as { result: Record<string, unknown> };
    payload.result.percentile = 'competitive';
    payload.result.internalMetadata = { shouldNotReachRenderer: true };

    const result = validatePdfRenderRequest(request);

    expect(result).toMatchObject({ success: true, data: { kind: 'cvRoast', payload: { result: {} } } });
    expect(result).not.toHaveProperty('data.payload.result.percentile');
    expect(result).not.toHaveProperty('data.payload.result.internalMetadata');
  });

  it('accepts older salary and mock-interview rows without narrative, disclaimer or delivery tips', () => {
    const salary = structuredClone(PDF_REQUESTS.salary);
    delete salary.payload.result.narrative;
    delete salary.payload.result.disclaimer;
    const mockInterview = structuredClone(PDF_REQUESTS.mockInterview);
    delete mockInterview.payload.result.deliveryTips;

    expect(validatePdfRenderRequest(salary)).toEqual({ success: true, data: salary });
    expect(validatePdfRenderRequest(mockInterview)).toEqual({ success: true, data: mockInterview });
  });

  it('accepts saved Brand Boost headlines stored as plain text', () => {
    const request = structuredClone(PDF_REQUESTS.brandBoost);
    request.payload.result.rewrites!.headlines = ['Analytics leader | Marketplace strategy'];

    expect(validatePdfRenderRequest(request)).toEqual({ success: true, data: request });
  });

  it('distinguishes an unsupported render kind, the retired resumeBuilder report included', () => {
    for (const kind of ['jobTracker', 'resumeBuilder', 'constructor']) {
      expect(validatePdfRenderRequest({ kind, filename: 'report', payload: {} })).toEqual({
        success: false,
        reason: 'unsupportedKind',
      });
    }
  });

  it('drops unknown keys inside an AI result or a CV instead of refusing the export', () => {
    const roast = structuredClone(PDF_REQUESTS.cvRoast) as unknown as {
      payload: { result: { atsScore: Record<string, unknown>; sections: Array<Record<string, unknown>> } };
    };
    roast.payload.result.atsScore.newScoreDetail = 'from a newer model';
    roast.payload.result.sections[0].confidence = 0.9;
    const cv = structuredClone(PDF_REQUESTS.resumeDocument) as unknown as {
      payload: { result: { header: Record<string, unknown>; experiences: Array<Record<string, unknown>> } };
    };
    cv.payload.result.header.github = 'ada';
    cv.payload.result.experiences[0].team = 'Analytical Engine';

    const roastResult = validatePdfRenderRequest(roast);
    const cvResult = validatePdfRenderRequest(cv);
    expect(roastResult).toMatchObject({ success: true });
    expect(roastResult).not.toHaveProperty('data.payload.result.atsScore.newScoreDetail');
    expect(cvResult).toMatchObject({ success: true });
    expect(cvResult).not.toHaveProperty('data.payload.result.header.github');
  });

  it('bounds the CV by the Mi CV document limits', () => {
    const request = structuredClone(PDF_REQUESTS.resumeDocument);
    request.payload.result.experiences[0].bullets = Array.from({ length: 16 }, (_, i) => `Bullet ${i}`);
    expect(validatePdfRenderRequest(request)).toEqual({ success: false, reason: 'invalidPayload' });
    const longDate = structuredClone(PDF_REQUESTS.resumeDocument);
    longDate.payload.result.experiences[0].startDate = 'x'.repeat(41);
    expect(validatePdfRenderRequest(longDate)).toEqual({ success: false, reason: 'invalidPayload' });
  });

  it('rejects overlong nested career text', () => {
    const request = structuredClone(PDF_REQUESTS.coverLetter);
    request.payload.result.letter = 'x'.repeat(32_001);

    expect(validatePdfRenderRequest(request)).toEqual({ success: false, reason: 'invalidPayload' });
  });

  it('rejects overlong arrays and filenames', () => {
    const arrayRequest = structuredClone(PDF_REQUESTS.cvRoast);
    arrayRequest.payload.result.hardTruths = Array.from({ length: 101 }, (_, index) => `truth-${index}`);
    const filenameRequest = { ...PDF_REQUESTS.salary, filename: 'x'.repeat(161) };

    expect(validatePdfRenderRequest(arrayRequest)).toEqual({ success: false, reason: 'invalidPayload' });
    expect(validatePdfRenderRequest(filenameRequest)).toEqual({ success: false, reason: 'invalidPayload' });
  });

  it.each(['cvRoast', 'resumeDocument', 'brandBoost', 'coverLetter', 'mockInterview'] as const)(
    'accepts a supported locale and rejects an unknown one for %s',
    (kind) => {
      const base = PDF_REQUESTS[kind];
      const withLocale = { ...base, payload: { ...base.payload, locale: 'fr' } };
      const unknownLocale = { ...base, payload: { ...base.payload, locale: 'de' } };

      expect(validatePdfRenderRequest(withLocale)).toEqual({ success: true, data: withLocale });
      expect(validatePdfRenderRequest(unknownLocale)).toEqual({ success: false, reason: 'invalidPayload' });
    },
  );

  it('rejects unknown top-level and payload fields', () => {
    expect(validatePdfRenderRequest({ ...PDF_REQUESTS.salary, planCode: 'elite_6m_1500' })).toEqual({
      success: false,
      reason: 'invalidPayload',
    });
    expect(
      validatePdfRenderRequest({
        ...PDF_REQUESTS.salary,
        payload: { ...PDF_REQUESTS.salary.payload, userId: 'user-controlled' },
      }),
    ).toEqual({ success: false, reason: 'invalidPayload' });
  });
});

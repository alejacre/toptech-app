// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { silenceConsoleError } from './helpers';
import { mockConvexMutation } from './integration-helpers';
import { CONSENT_VERSION } from '@/lib/career-diagnostic/copy';

vi.mock('@/lib/api/with-rate-limit', () => ({
  withRateLimit: (handler: (req: NextRequest) => Promise<Response>) => handler,
}));

const submitMock = vi.fn(async (_args: unknown) => ({ segment: 'D', score: 6, maxScore: 9 }));

import { POST } from '@/app/api/career-diagnostic/route';

const body = {
  name: 'Ana',
  email: 'ana@example.com',
  linkedinUrl: 'linkedin.com/in/ana',
  formVersion: 'short-v1',
  answers: [
    { questionId: 'breakpoint', optionId: 'failInterviews' },
    { questionId: 'timeline', optionId: 'm6to12' },
    { questionId: 'experience', optionId: 'y6to9' },
  ],
  consentVersion: CONSENT_VERSION,
  locale: 'es',
  origin: { utm_source: 'linkedin' },
  website: '',
};

function makeReq(payload: Record<string, unknown>): NextRequest {
  return new NextRequest('http://localhost:3000/api/career-diagnostic', {
    method: 'POST',
    body: JSON.stringify(payload),
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('POST /api/career-diagnostic', () => {
  let restore: () => void;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('CAREER_DIAGNOSTIC_ENABLED', 'true');
    vi.stubEnv('NEXT_PUBLIC_OFFER_ENABLED', 'true');
    mockConvexMutation('careerDiagnosticLeads:submit', submitMock);
    restore = silenceConsoleError();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    restore();
  });

  it('is not found while the launch flag is off', async () => {
    vi.stubEnv('CAREER_DIAGNOSTIC_ENABLED', 'false');
    const res = await POST(makeReq(body));
    expect(res.status).toBe(404);
    expect(submitMock).not.toHaveBeenCalled();
  });

  it('persists through the server bridge and returns the segment', async () => {
    const res = await POST(makeReq(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, segment: 'D' });
    expect(submitMock.mock.calls[0][0]).toMatchObject({
      email: 'ana@example.com',
      linkedinUrl: 'https://linkedin.com/in/ana',
      consentVersion: CONSENT_VERSION,
    });
    expect(submitMock.mock.calls[0][0]).toHaveProperty('bridgeSecret');
    expect(submitMock.mock.calls[0][0]).not.toHaveProperty('website');
    expect(submitMock.mock.calls[0][0]).not.toHaveProperty('marketingOptIn');
  });

  it('forwards the optional marketing opt-in to Convex', async () => {
    const res = await POST(makeReq({ ...body, marketingOptIn: true }));
    expect(res.status).toBe(200);
    expect(submitMock.mock.calls[0][0]).toMatchObject({ marketingOptIn: true });
  });

  it('names the invalid field without touching Convex', async () => {
    const res = await POST(makeReq({ ...body, linkedinUrl: 'https://github.com/ana' }));
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ success: false, field: 'linkedinUrl' });
    expect((await POST(makeReq({ ...body, marketingOptIn: 'yes' }))).status).toBe(400);
    expect(submitMock).not.toHaveBeenCalled();
  });

  it('answers a filled honeypot like a success but stores nothing', async () => {
    const res = await POST(makeReq({ ...body, website: 'https://spam.example' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, segment: 'D' });
    expect(submitMock).not.toHaveBeenCalled();
  });

  describe('long form', () => {
    const longBody = {
      ...body,
      formVersion: 'long-v1',
      answers: [
        ['area', 'data'],
        ['experience', 'y3to5'],
        ['motivation', 'grow'],
        ['stage', 'notStarted'],
        ['brakes', 'layoffs'],
        ['timeline', 'noDate'],
        ['ai', 'unaffected'],
        ['budget', 'free'],
      ].map(([questionId, optionId]) => ({ questionId, optionId })),
      freeText: '  No me atrevo  ',
    };

    it('sends the Pro CTA as the legacy `offer` value, which the previous long-form bundle maps (#304)', async () => {
      submitMock.mockResolvedValueOnce({ segment: 'D', score: 12, maxScore: 15, classification: 'hot' } as never);
      const res = await POST(makeReq(longBody));
      const { cta } = await res.json();
      expect(cta).toEqual({ primary: 'offer', secondary: 'tool' });
      // The previous client only knew call/offer/tool: every value it receives must have a destination.
      const previousClientTargets = new Set(['call', 'offer', 'tool']);
      expect(previousClientTargets.has(cta.primary) && previousClientTargets.has(cta.secondary)).toBe(true);
    });

    it('forwards the trimmed free text and returns what the result needs to route its CTA', async () => {
      submitMock.mockResolvedValueOnce({
        segment: 'E',
        score: 3,
        maxScore: 15,
        classification: 'cold',
        secondBrake: undefined,
        salaryGap: undefined,
      } as never);
      const res = await POST(makeReq(longBody));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ success: true, segment: 'E', cta: { primary: 'tool', secondary: 'offer' } });
      expect(submitMock.mock.calls[0][0]).toMatchObject({ formVersion: 'long-v1', freeText: 'No me atrevo' });
    });

    it('answers 400, not 500, for an inherited property name as form version', async () => {
      expect((await POST(makeReq({ ...longBody, formVersion: 'toString' }))).status).toBe(400);
    });

    it('rejects free text over 280 characters and answers that break the skip logic', async () => {
      expect((await POST(makeReq({ ...longBody, freeText: 'x'.repeat(281) }))).status).toBe(400);
      const withSearch = [...longBody.answers, { questionId: 'breakpoint', optionId: 'notCalled' }];
      expect((await POST(makeReq({ ...longBody, answers: withSearch }))).status).toBe(400);
      expect(submitMock).not.toHaveBeenCalled();
    });

    it('scores a honeypot hit locally, routing the CTA like a real lead', async () => {
      const res = await POST(makeReq({ ...longBody, website: 'https://spam.example' }));
      expect(await res.json()).toEqual({ success: true, segment: 'E', cta: { primary: 'tool', secondary: 'offer' } });
      expect(submitMock).not.toHaveBeenCalled();
    });
  });

  it('returns 500 when the lead cannot be persisted', async () => {
    submitMock.mockRejectedValueOnce(new Error('convex down'));
    expect((await POST(makeReq(body))).status).toBe(500);
  });
});

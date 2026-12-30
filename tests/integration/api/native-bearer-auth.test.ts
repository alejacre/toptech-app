// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { setupApiRouteMocks, resetApiRouteMocks, silenceConsoleError } from './helpers';
import {
  authBoundaryCalls,
  mockAuthenticatedUser,
  mockBearerToken,
  mockConvexMutation,
  mockConvexQuery,
} from './integration-helpers';
import { PLAN_LIMIT_CODE } from '@/lib/api/api-error';

setupApiRouteMocks();

vi.mock('@/lib/ai/features/cv-roast/params', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  buildCVRoastJobParams: vi.fn().mockReturnValue({
    systemPrompt: 'test system prompt',
    userMessage: '[]',
    toolDefinition: '{"name":"submit_cv_analysis","description":"test","input_schema":{"type":"object"}}',
  }),
}));

import { POST as roastCv } from '@/app/api/roast-cv/route';
import { POST as voiceSession } from '@/app/api/mock-interview/voice/session/route';
import { POST as voiceCoach } from '@/app/api/mock-interview/voice/coach/route';
import { POST as voiceAnalyze } from '@/app/api/mock-interview/voice/analyze/route';

/**
 * The native iOS app has no session cookie: it sends its Convex Auth JWT as
 * `Authorization: Bearer`. Every route it uses must resolve the user from that
 * token only, refuse a token Convex rejects with a 401 (never the cookie,
 * never anonymous), and keep the rate limit and plan checks.
 */

const VALID = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1c2VyfHNlc3Npb24ifQ.dmFsaWQ';
const EXPIRED = 'eyJhbGciOiJSUzI1NiJ9.eyJzdWIiOiJ1c2VyfG9sZCJ9.ZXhwaXJlZA';

function bearerRequest(path: string, body: unknown, authorization = `Bearer ${VALID}`, origin?: string) {
  return new NextRequest(`https://www.toptech.es${path}`, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', authorization, ...(origin && { origin }) },
  });
}

const routes = [
  {
    name: '/api/roast-cv',
    path: '/api/roast-cv',
    handler: roastCv,
    body: { cvContent: 'A'.repeat(150), brutalityLevel: 'brutal' },
    expectSuccess: async (response: Response) => {
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ success: true, jobId: 'job_native' });
    },
  },
  {
    name: '/api/mock-interview/voice/session',
    path: '/api/mock-interview/voice/session',
    handler: voiceSession,
    body: {
      sdp: 'v=0 fake offer',
      company: 'amazon',
      role: 'Product Manager',
      interviewType: 'mixed',
      durationMinutes: 15,
      language: 'es',
    },
    expectSuccess: async (response: Response) => {
      expect(response.status).toBe(201);
      expect(await response.json()).toMatchObject({ sessionId: 'session_1', sdp: 'v=0 answer' });
    },
  },
  {
    name: '/api/mock-interview/voice/coach',
    path: '/api/mock-interview/voice/coach',
    handler: voiceCoach,
    body: { sessionId: 'session_1', question: '¿Qué hiciste tú?', answer: 'Lideré el lanzamiento.', turnIndex: 3 },
    expectSuccess: async (response: Response) => {
      expect(response.status).toBe(200);
      expect(await response.text()).toBe('Bien.');
    },
  },
  {
    name: '/api/mock-interview/voice/analyze',
    path: '/api/mock-interview/voice/analyze',
    handler: voiceAnalyze,
    body: { sessionId: 'session_1', locale: 'es' },
    expectSuccess: async (response: Response) => {
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ success: true, jobId: 'job_native' });
    },
  },
];

function stubOpenAi() {
  const sse = [
    { type: 'response.output_text.delta', delta: 'Bien.' },
    { type: 'response.completed', response: { usage: { input_tokens: 10, output_tokens: 2 } } },
  ]
    .map((event) => `event: x\ndata: ${JSON.stringify(event)}\n\n`)
    .join('');
  const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
    String(input).includes('/realtime/')
      ? new Response('v=0 answer', { status: 201, headers: { Location: '/v1/realtime/calls/rtc_abc123456789' } })
      : new Response(sse, { status: 200 }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function stubBackend(route?: { name: string }) {
  mockConvexMutation('aiJobs:create', async () => 'job_native');
  mockConvexMutation('voiceInterviews:reserve', async () => ({
    sessionId: 'session_1',
    reservedSeconds: 1020,
    plannedSeconds: 900,
  }));
  mockConvexMutation('voiceInterviews:reserveCoachTip', async () => 'reserved');
  // Enough answered time for the analysis; the coach needs a live call.
  mockConvexQuery('voiceInterviews:getSession', {
    _id: 'session_1',
    status: route?.name.endsWith('/coach') ? 'live' : 'ended',
    company: 'amazon',
    role: 'PM',
    interviewType: 'mixed',
    durationMinutes: 15,
    language: 'es',
    usedSeconds: 300,
    liveFeedback: true,
    cvSource: { kind: 'none' },
    coachTips: [],
    coachTipsUsed: 0,
    transcript: [
      { speaker: 'interviewer', text: 'Háblame de ti.' },
      { speaker: 'candidate', text: 'Soy PM en una fintech.' },
    ],
  });
}

describe.each(routes)('$name with a native Bearer token', (route) => {
  let restoreConsole: () => void;
  let fetchMock: ReturnType<typeof stubOpenAi>;

  beforeEach(() => {
    resetApiRouteMocks();
    restoreConsole = silenceConsoleError();
    process.env.OPENAI_API_KEY = 'sk-test';
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = 'bridge';
    fetchMock = stubOpenAi();
    stubBackend(route);
  });

  afterEach(() => {
    restoreConsole();
    vi.unstubAllGlobals();
    delete process.env.OPENAI_API_KEY;
  });

  it('serves the token holder without any session cookie', async () => {
    mockAuthenticatedUser({ email: 'ana@example.com' });
    mockBearerToken(VALID);

    const response = await route.handler(bearerRequest(route.path, route.body));

    await route.expectSuccess(response);
    expect(authBoundaryCalls()).toMatchObject({ cookieClientRequests: 0 });
    expect(authBoundaryCalls().bearerTokens).toContain(VALID);
  });

  it('answers 401 for a token Convex refuses and does no work', async () => {
    mockAuthenticatedUser();
    mockBearerToken(VALID);
    const create = vi.fn();
    mockConvexMutation('aiJobs:create', create);
    mockConvexMutation('voiceInterviews:reserve', create);

    const response = await route.handler(bearerRequest(route.path, route.body, `Bearer ${EXPIRED}`));

    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe('Bearer error="invalid_token"');
    expect(create).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    // A valid web cookie on the same request is not used as a fallback either.
    expect(authBoundaryCalls().cookieClientRequests).toBe(0);
  });

  it('answers 401 for a malformed Authorization header even when a cookie session exists', async () => {
    mockAuthenticatedUser();

    const response = await route.handler(bearerRequest(route.path, route.body, 'Bearer not-a-jwt'));

    expect(response.status).toBe(401);
    expect(authBoundaryCalls()).toEqual({ bearerTokens: [], cookieClientRequests: 0 });
  });

  it('refuses a Bearer request posted from another site', async () => {
    mockAuthenticatedUser();
    mockBearerToken(VALID);

    const response = await route.handler(
      bearerRequest(route.path, route.body, `Bearer ${VALID}`, 'https://evil.example'),
    );

    expect(response.status).toBe(403);
    expect(authBoundaryCalls().bearerTokens).toEqual([]);
  });

  it('keeps the rate limit: 429 before the token is even checked', async () => {
    mockAuthenticatedUser({ rateLimitAllowed: false });
    mockBearerToken(VALID);

    const response = await route.handler(bearerRequest(route.path, route.body));

    expect(response.status).toBe(429);
    expect(authBoundaryCalls().bearerTokens).toEqual([]);
  });
});

describe('/api/roast-cv plan check with a native Bearer token', () => {
  beforeEach(() => {
    resetApiRouteMocks();
    stubBackend();
  });

  it(`answers 403 ${PLAN_LIMIT_CODE} when the token holder has no CV roasts left`, async () => {
    mockAuthenticatedUser({ entitlements: { remainingByFeature: { cvRoast: 0 } } });
    mockBearerToken(VALID);
    const create = vi.fn();
    mockConvexMutation('aiJobs:create', create);

    const response = await roastCv(bearerRequest('/api/roast-cv', routes[0].body));

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ success: false, code: PLAN_LIMIT_CODE });
    expect(create).not.toHaveBeenCalled();
  });
});

// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConvexError } from 'convex/values';
import { setupApiRouteMocks, resetApiRouteMocks, makeJsonRequest, silenceConsoleError } from './helpers';
import { mockConvexMutation, mockConvexQuery } from './integration-helpers';

setupApiRouteMocks();

import { POST as createSession } from '@/app/api/mock-interview/voice/session/route';
import { POST as analyze } from '@/app/api/mock-interview/voice/analyze/route';
import { POST as coach } from '@/app/api/mock-interview/voice/coach/route';

const sessionBody = {
  sdp: 'v=0 fake offer',
  company: 'amazon',
  role: 'Product Manager',
  interviewType: 'mixed',
  durationMinutes: 15,
  language: 'es',
};

describe('POST /api/mock-interview/voice/session', () => {
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
  let restoreConsole: () => void;

  beforeEach(() => {
    resetApiRouteMocks();
    restoreConsole = silenceConsoleError();
    process.env.OPENAI_API_KEY = 'sk-test';
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = 'bridge';
    fetchMock = vi.fn(
      async () =>
        new Response('v=0 answer', { status: 201, headers: { Location: '/v1/realtime/calls/rtc_abc123456789' } }),
    );
    vi.stubGlobal('fetch', fetchMock);
    mockConvexMutation('voiceInterviews:reserve', async () => ({
      sessionId: 'session_1',
      reservedSeconds: 1020,
      plannedSeconds: 900,
    }));
  });
  afterEach(() => {
    restoreConsole();
    vi.unstubAllGlobals();
    delete process.env.OPENAI_API_KEY;
  });

  it('starts no call and reserves no minutes when the AI kill switch is on', async () => {
    vi.stubEnv('AI_DISABLED', 'true');
    const reserve = vi.fn();
    mockConvexMutation('voiceInterviews:reserve', reserve);

    const response = await createSession(
      makeJsonRequest('http://localhost/api/mock-interview/voice/session', sessionBody),
    );

    vi.unstubAllEnvs();
    // 503 is the "voice service unavailable" copy on the client.
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'AI_DISABLED' });
    expect(reserve).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reserves before minting, sends the production session config and attaches the call id', async () => {
    const order: string[] = [];
    let attached: Record<string, unknown> | undefined;
    mockConvexMutation('voiceInterviews:reserve', async () => {
      order.push('reserve');
      return { sessionId: 'session_1', reservedSeconds: 1020, plannedSeconds: 900 };
    });
    mockConvexMutation('voiceInterviews:attachCall', async (args) => {
      order.push('attach');
      attached = args as Record<string, unknown>;
    });
    fetchMock.mockImplementation(async () => {
      order.push('mint');
      return new Response('v=0 answer', { status: 201, headers: { Location: '/v1/realtime/calls/rtc_abc123456789' } });
    });

    const response = await createSession(
      makeJsonRequest('http://localhost/api/mock-interview/voice/session', sessionBody),
    );

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      sessionId: 'session_1',
      sdp: 'v=0 answer',
      reservedSeconds: 1020,
      plannedSeconds: 900,
    });
    expect(order).toEqual(['reserve', 'mint', 'attach']);
    expect(attached).toMatchObject({ sessionId: 'session_1', callId: 'rtc_abc123456789', bridgeSecret: 'bridge' });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.openai.com/v1/realtime/calls');
    const session = JSON.parse((init.body as FormData).get('session') as string);
    expect(session).toMatchObject({
      type: 'realtime',
      model: 'gpt-realtime-2.1',
      audio: { output: { voice: 'marin' } },
    });
    expect(session.instructions).toContain('Amazon');
    expect((init.headers as Record<string, string>)['OpenAI-Safety-Identifier']).toMatch(/^[a-f0-9]{32}$/);
  });

  it('gives the interviewer the CV and the posting, never salary, notes or TOPTECH insights', async () => {
    let reserved: Record<string, unknown> | undefined;
    mockConvexMutation('voiceInterviews:reserve', async (args) => {
      reserved = args as Record<string, unknown>;
      return { sessionId: 'session_1', reservedSeconds: 1020, plannedSeconds: 900 };
    });
    mockConvexMutation('voiceInterviews:attachCall', async () => undefined);
    mockConvexQuery('jobApplications:getById', {
      _id: 'app_1',
      company: 'Cabify',
      role: 'Data Analyst',
      jobDescription: 'SQL, experimentation and dashboards.',
      salaryMin: 55000,
      notes: 'Laura: push for 60k',
    });
    mockConvexQuery('resumeDocuments:getById', {
      header: { name: 'Ana' },
      summary: 'Analyst at Acme, built the churn dashboard.',
      experiences: [],
      education: [],
      skills: ['SQL'],
      languages: [],
      certifications: [],
      customSections: [],
    });
    mockConvexQuery('cvRoasts:getMyRecent', [{ id: 'roast_1' }]);

    const response = await createSession(
      makeJsonRequest('http://localhost/api/mock-interview/voice/session', {
        ...sessionBody,
        company: 'general',
        companyName: 'Cabify',
        jobApplicationId: 'app_1',
        cv: { kind: 'resume', id: 'doc_1' },
        liveFeedback: true,
      }),
    );
    expect(response.status).toBe(201);
    expect(reserved).toMatchObject({ cvSource: { kind: 'resume', id: 'doc_1' }, liveFeedback: true });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const instructions = JSON.parse((init.body as FormData).get('session') as string).instructions as string;
    expect(instructions).toContain('built the churn dashboard');
    expect(instructions).toContain('SQL, experimentation and dashboards.');
    expect(instructions).not.toContain('55000');
    expect(instructions).not.toContain('push for 60k');
  });

  it('answers 402 without minting when the minutes are spent', async () => {
    mockConvexMutation('voiceInterviews:reserve', async () => {
      throw new ConvexError({ code: 'NO_MINUTES' });
    });
    const response = await createSession(
      makeJsonRequest('http://localhost/api/mock-interview/voice/session', sessionBody),
    );
    expect(response.status).toBe(402);
    expect(await response.json()).toEqual({ error: 'NO_MINUTES' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('answers 403 BLOCKED for a blocked account', async () => {
    mockConvexMutation('voiceInterviews:reserve', async () => {
      throw new ConvexError({ code: 'BLOCKED' });
    });
    const response = await createSession(
      makeJsonRequest('http://localhost/api/mock-interview/voice/session', sessionBody),
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'BLOCKED' });
  });

  it('releases the reservation when OpenAI refuses the call', async () => {
    const released = vi.fn();
    mockConvexMutation('voiceInterviews:failReservation', released);
    fetchMock.mockResolvedValue(new Response('prompt echo with career data', { status: 500 }));

    const response = await createSession(
      makeJsonRequest('http://localhost/api/mock-interview/voice/session', sessionBody),
    );
    expect(response.status).toBe(502);
    expect(released).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'session_1' }));
  });

  it('rejects an invalid length or company before reserving', async () => {
    const reserve = vi.fn();
    mockConvexMutation('voiceInterviews:reserve', reserve);
    const response = await createSession(
      makeJsonRequest('http://localhost/api/mock-interview/voice/session', { ...sessionBody, durationMinutes: 45 }),
    );
    expect(response.status).toBe(400);
    expect(reserve).not.toHaveBeenCalled();
  });
});

describe('POST /api/mock-interview/voice/analyze', () => {
  const endedSession = {
    _id: 'session_1',
    status: 'ended',
    company: 'amazon',
    role: 'PM',
    interviewType: 'mixed',
    durationMinutes: 15,
    language: 'es',
    usedSeconds: 300,
    transcript: [
      { speaker: 'interviewer', text: 'Háblame de ti.' },
      { speaker: 'candidate', text: 'Soy PM en una fintech.' },
    ],
  };

  beforeEach(() => {
    resetApiRouteMocks();
  });

  it('analyses the server-stored transcript and persists through the voice context', async () => {
    let createArgs: Record<string, unknown> | undefined;
    mockConvexQuery('voiceInterviews:getSession', endedSession);
    mockConvexMutation('aiJobs:create', async (args) => {
      createArgs = args as Record<string, unknown>;
      return 'job_1';
    });

    const response = await analyze(
      makeJsonRequest('http://localhost/api/mock-interview/voice/analyze', { sessionId: 'session_1', locale: 'es' }),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ success: true, jobId: 'job_1' });
    expect(createArgs).toMatchObject({
      type: 'mockInterviewVoice',
      persistContext: { feature: 'mockInterviewVoice', voiceSessionId: 'session_1', locale: 'es' },
    });
    expect(String(createArgs?.userMessage)).toContain('[C] Soy PM en una fintech.');
  });

  it('does not analyse without the CV the interviewer read when it cannot be loaded', async () => {
    const restoreConsole = silenceConsoleError();
    const create = vi.fn();
    mockConvexQuery('voiceInterviews:getSession', { ...endedSession, cvSource: { kind: 'roast', id: 'roast_1' } });
    mockConvexQuery('cvRoasts:getById', async () => {
      throw new Error('fetch failed');
    });
    mockConvexMutation('aiJobs:create', create);

    const response = await analyze(
      makeJsonRequest('http://localhost/api/mock-interview/voice/analyze', { sessionId: 'session_1', locale: 'es' }),
    );

    expect(response.status).toBe(500);
    expect(create).not.toHaveBeenCalled();
    restoreConsole();
  });

  it('names the same company as the interviewer: the candidatura of a general call', async () => {
    let createArgs: Record<string, unknown> | undefined;
    mockConvexQuery('voiceInterviews:getSession', {
      ...endedSession,
      company: 'general',
      jobApplicationId: 'app_1',
      cvSource: { kind: 'none' },
    });
    mockConvexQuery('jobApplications:getById', { _id: 'app_1', company: 'Cabify', role: 'PM' });
    mockConvexMutation('aiJobs:create', async (args) => {
      createArgs = args as Record<string, unknown>;
      return 'job_1';
    });

    const response = await analyze(
      makeJsonRequest('http://localhost/api/mock-interview/voice/analyze', { sessionId: 'session_1', locale: 'es' }),
    );
    expect(response.status).toBe(200);
    expect(JSON.stringify(createArgs)).toContain('Cabify');
  });

  it('refuses a call with no answers', async () => {
    mockConvexQuery('voiceInterviews:getSession', { ...endedSession, transcript: [endedSession.transcript[0]] });
    const response = await analyze(
      makeJsonRequest('http://localhost/api/mock-interview/voice/analyze', { sessionId: 'session_1', locale: 'es' }),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'NO_ANSWERS' });
  });

  it('refuses a call too short to have been an interview', async () => {
    mockConvexQuery('voiceInterviews:getSession', { ...endedSession, usedSeconds: 12 });
    const response = await analyze(
      makeJsonRequest('http://localhost/api/mock-interview/voice/analyze', { sessionId: 'session_1', locale: 'es' }),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: 'NO_ANSWERS' });
  });

  it('follows an analysis that is still running instead of starting another', async () => {
    const create = vi.fn();
    mockConvexQuery('voiceInterviews:getSession', { ...endedSession, analysisJobId: 'job_running' });
    mockConvexQuery('aiJobs:getStatus', { status: 'processing' });
    mockConvexMutation('aiJobs:create', create);
    const response = await analyze(
      makeJsonRequest('http://localhost/api/mock-interview/voice/analyze', { sessionId: 'session_1', locale: 'es' }),
    );
    expect(await response.json()).toMatchObject({ success: true, jobId: 'job_running' });
    expect(create).not.toHaveBeenCalled();
  });

  it('returns the saved report once it exists', async () => {
    mockConvexQuery('voiceInterviews:getSession', { ...endedSession, mockInterviewId: 'mi_1' });
    const response = await analyze(
      makeJsonRequest('http://localhost/api/mock-interview/voice/analyze', { sessionId: 'session_1', locale: 'es' }),
    );
    expect(await response.json()).toMatchObject({ success: true, resultId: 'mi_1' });
  });
});

describe('POST /api/mock-interview/voice/coach', () => {
  const liveSession = {
    _id: 'session_1',
    status: 'live',
    company: 'amazon',
    role: 'PM',
    language: 'es',
    liveFeedback: true,
    cvSource: { kind: 'none' },
    coachTips: [],
    coachTipsUsed: 0,
  };
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

  beforeEach(() => {
    resetApiRouteMocks();
    process.env.OPENAI_API_KEY = 'sk-test';
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = 'bridge';
    const sse = [
      { type: 'response.output_text.delta', delta: 'Bien: ' },
      { type: 'response.output_text.delta', delta: 'clara.' },
      { type: 'response.completed', response: { usage: { input_tokens: 120, output_tokens: 30 } } },
    ]
      .map((event) => `event: x\ndata: ${JSON.stringify(event)}\n\n`)
      .join('');
    fetchMock = vi.fn(async () => new Response(sse, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    mockConvexMutation('voiceInterviews:reserveCoachTip', async () => 'reserved');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.OPENAI_API_KEY;
  });

  it('gives no tip when the AI kill switch is on', async () => {
    vi.stubEnv('AI_DISABLED', 'true');

    const response = await coach(
      makeJsonRequest('http://localhost/api/mock-interview/voice/coach', {
        sessionId: 'session_1',
        question: 'Q',
        answer: 'A',
        turnIndex: 0,
      }),
    );

    vi.unstubAllEnvs();
    expect(response.status).toBe(503);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  const body = { sessionId: 'session_1', question: '¿Qué hiciste tú?', answer: 'Lideré el lanzamiento.', turnIndex: 3 };

  it('streams the tip on the fast model and records it on the call', async () => {
    let recorded: Record<string, unknown> | undefined;
    mockConvexQuery('voiceInterviews:getSession', liveSession);
    mockConvexMutation('voiceInterviews:recordCoachTip', async (args) => {
      recorded = args as Record<string, unknown>;
    });

    const response = await coach(makeJsonRequest('http://localhost/api/mock-interview/voice/coach', body));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('Bien: clara.');
    expect(recorded).toMatchObject({
      sessionId: 'session_1',
      turnIndex: 3,
      text: 'Bien: clara.',
      inputTokens: 120,
      reserved: true,
    });
    const sent = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string);
    expect(sent).toMatchObject({ model: 'gpt-6-luna', stream: true, store: false, reasoning: { effort: 'low' } });
    expect(sent.input).toContain('<CANDIDATE_ANSWER>');
  });

  it('reserves the slot before calling OpenAI and refuses when Convex says the ceiling is reached', async () => {
    mockConvexQuery('voiceInterviews:getSession', liveSession);
    mockConvexMutation('voiceInterviews:reserveCoachTip', async () => 'limit');

    const response = await coach(makeJsonRequest('http://localhost/api/mock-interview/voice/coach', body));

    expect(response.status).toBe(429);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('still gives a tip when the CV cannot be read, and logs it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockConvexQuery('voiceInterviews:getSession', { ...liveSession, cvSource: { kind: 'resume', id: 'doc_1' } });
    mockConvexQuery('resumeDocuments:getById', async () => {
      throw new Error('fetch failed');
    });
    mockConvexMutation('voiceInterviews:recordCoachTip', async () => undefined);

    const response = await coach(makeJsonRequest('http://localhost/api/mock-interview/voice/coach', body));

    expect(await response.text()).toBe('Bien: clara.');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('CV unavailable'), 'Error');
    warn.mockRestore();
  });

  it('gives the slot back when OpenAI fails', async () => {
    const restoreConsole = silenceConsoleError();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const release = vi.fn(async () => null);
    mockConvexQuery('voiceInterviews:getSession', liveSession);
    mockConvexMutation('voiceInterviews:releaseCoachTip', release);
    fetchMock.mockResolvedValueOnce(new Response('busy', { status: 503 }));

    const response = await coach(makeJsonRequest('http://localhost/api/mock-interview/voice/coach', body));

    expect(response.status).toBe(502);
    expect(release).toHaveBeenCalledOnce();
    warn.mockRestore();
    restoreConsole();
  });

  it('still records the billed tokens when the tip cannot be stored', async () => {
    let ledger: Record<string, unknown> | undefined;
    mockConvexQuery('voiceInterviews:getSession', liveSession);
    mockConvexMutation('voiceInterviews:recordCoachTip', async () => {
      throw new ConvexError({ code: 'NOT_FOUND' });
    });
    mockConvexMutation('aiSpend:recordServerUsage', async (args) => {
      ledger = args as Record<string, unknown>;
      return null;
    });

    const response = await coach(makeJsonRequest('http://localhost/api/mock-interview/voice/coach', body));

    expect(await response.text()).toBe('Bien: clara.');
    expect(ledger).toMatchObject({ source: 'voiceCoach', inputTokens: 120, outputTokens: 30 });
  });

  it('does not write the ledger again when the tip write may have committed', async () => {
    const restoreConsole = silenceConsoleError();
    const ledger = vi.fn(async () => null);
    mockConvexQuery('voiceInterviews:getSession', liveSession);
    mockConvexMutation('voiceInterviews:recordCoachTip', async () => {
      throw new Error('fetch failed');
    });
    mockConvexMutation('aiSpend:recordServerUsage', ledger);

    const response = await coach(makeJsonRequest('http://localhost/api/mock-interview/voice/coach', body));

    expect(await response.text()).toBe('Bien: clara.');
    expect(ledger).not.toHaveBeenCalled();
    restoreConsole();
  });

  it('records the usage of a response cut off at the token ceiling', async () => {
    let recorded: Record<string, unknown> | undefined;
    mockConvexQuery('voiceInterviews:getSession', liveSession);
    mockConvexMutation('voiceInterviews:recordCoachTip', async (args) => {
      recorded = args as Record<string, unknown>;
    });
    const sse = [
      { type: 'response.output_text.delta', delta: 'Bien' },
      { type: 'response.incomplete', response: { usage: { input_tokens: 90, output_tokens: 400 } } },
    ]
      .map((event) => `event: x\ndata: ${JSON.stringify(event)}\n\n`)
      .join('');
    fetchMock.mockResolvedValueOnce(new Response(sse, { status: 200 }));

    const response = await coach(makeJsonRequest('http://localhost/api/mock-interview/voice/coach', body));

    expect(await response.text()).toBe('Bien');
    expect(recorded).toMatchObject({ inputTokens: 90, outputTokens: 400 });
  });

  it('refuses when the call was started without live feedback', async () => {
    mockConvexQuery('voiceInterviews:getSession', { ...liveSession, liveFeedback: false });
    const response = await coach(makeJsonRequest('http://localhost/api/mock-interview/voice/coach', body));
    expect(response.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses once 40 tips were billed, even if they overwrote one turn', async () => {
    mockConvexQuery('voiceInterviews:getSession', {
      ...liveSession,
      coachTips: [{ turnIndex: 0, question: 'Q', text: 'T' }],
      coachTipsUsed: 40,
    });
    const response = await coach(makeJsonRequest('http://localhost/api/mock-interview/voice/coach', body));
    expect(response.status).toBe(429);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses someone else's call", async () => {
    mockConvexQuery('voiceInterviews:getSession', null);
    const response = await coach(makeJsonRequest('http://localhost/api/mock-interview/voice/coach', body));
    expect(response.status).toBe(404);
  });
});

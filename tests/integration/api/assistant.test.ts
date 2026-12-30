// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setupApiRouteMocks, resetApiRouteMocks, makeJsonRequest } from './helpers';
import {
  mockConvexMutation,
  mockConvexQuery,
  mockUnauthenticatedUser,
  silenceConsoleError,
} from './integration-helpers';

const executeUserTool = vi.hoisted(() =>
  vi.fn(async () => ({ content: [{ type: 'text' as const, text: '{"id":"job_1"}' }] })),
);
vi.mock('@/lib/mcp/user/tool-registry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/mcp/user/tool-registry')>()),
  executeUserTool,
}));

setupApiRouteMocks();

import { POST as chat } from '@/app/api/assistant/route';
import { POST as action } from '@/app/api/assistant/action/route';

const chatBody = { messages: [{ role: 'user', content: '¿Cómo voy?' }], locale: 'es', page: { pathname: '/roadmap' } };
const emptyState = {
  hasProfile: false,
  jobs: [],
  activity: {
    cvRoasts: [],
    salaryAnalyses: [],
    linkedinReviews: [],
    mockInterviews: [],
    coverLetters: [],
    generatedResumes: [],
    resumeDocuments: [],
    jobApplications: [],
  },
};

function asTester(isTester = true) {
  mockConvexQuery('users:currentUser', { _id: 'user_1', email: 'laura@example.com', isTester });
}

describe('assistant routes', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    resetApiRouteMocks();
    vi.stubEnv('NEXT_PUBLIC_ASSISTANT_ENABLED', 'true');
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('rejects a request without a session', async () => {
    mockUnauthenticatedUser();
    expect((await chat(makeJsonRequest('http://localhost/api/assistant', chatBody))).status).toBe(401);
    expect((await action(makeJsonRequest('http://localhost/api/assistant/action', {}))).status).toBe(401);
  });

  it('answers 503 without calling OpenAI when the AI kill switch is on', async () => {
    asTester();
    vi.stubEnv('AI_DISABLED', 'true');

    const response = await chat(makeJsonRequest('http://localhost/api/assistant', chatBody));

    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ success: false, code: 'AI_DISABLED' });
    const english = await chat(makeJsonRequest('http://localhost/api/assistant', { ...chatBody, locale: 'en' }));
    expect(await english.json()).toEqual({
      success: false,
      code: 'AI_DISABLED',
      error: 'The assistant is temporarily paused. Please try again later.',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is unavailable when the flag is off, even for a tester', async () => {
    vi.stubEnv('NEXT_PUBLIC_ASSISTANT_ENABLED', 'false');
    asTester();
    expect((await chat(makeJsonRequest('http://localhost/api/assistant', chatBody))).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is unavailable to accounts that are neither admin nor tester', async () => {
    asTester(false);
    expect((await chat(makeJsonRequest('http://localhost/api/assistant', chatBody))).status).toBe(404);
    const res = await action(
      makeJsonRequest('http://localhost/api/assistant/action', { tool: 'add_job_application', input: {} }),
    );
    expect(res.status).toBe(404);
    expect(executeUserTool).not.toHaveBeenCalled();
  });

  it('answers a tester with the model reply', async () => {
    asTester();
    mockConvexQuery('assistant:getMyState', emptyState);
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'r1', output_text: 'Empieza por tu perfil.', output: [] }), { status: 200 }),
    );

    const res = await chat(makeJsonRequest('http://localhost/api/assistant', chatBody));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ reply: 'Empieza por tu perfil.', proposals: [] });
    const sent = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(sent.model).toBe('gpt-6-luna');
    expect(sent.instructions).toContain('USER_STATE');
  });

  it("records every round's tokens in the AI spend ledger, even when a later round fails", async () => {
    vi.stubEnv('STRIPE_WEBHOOK_BRIDGE_SECRET', 'bridge');
    asTester();
    mockConvexQuery('assistant:getMyState', emptyState);
    const recorded: unknown[] = [];
    mockConvexMutation('aiSpend:recordServerUsage', (args) => {
      recorded.push(args);
      return null;
    });
    const toolRound = (id: string) =>
      new Response(
        JSON.stringify({
          id,
          output: [{ type: 'function_call', name: 'get_ai_job_result', call_id: id, arguments: '{"jobId":"j1"}' }],
          usage: { input_tokens: 1_000, output_tokens: 50 },
        }),
        { status: 200 },
      );
    fetchMock.mockResolvedValueOnce(toolRound('r1')).mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          id: 'r2',
          output_text: 'Listo.',
          output: [],
          usage: { input_tokens: 1_200, output_tokens: 80 },
        }),
        {
          status: 200,
        },
      ),
    );

    expect((await chat(makeJsonRequest('http://localhost/api/assistant', chatBody))).status).toBe(200);
    expect(recorded).toEqual([{ bridgeSecret: 'bridge', source: 'assistant', inputTokens: 2_200, outputTokens: 130 }]);

    recorded.length = 0;
    const restore = silenceConsoleError();
    fetchMock
      .mockResolvedValueOnce(toolRound('r3'))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: 'boom' } }), { status: 500 }));
    expect((await chat(makeJsonRequest('http://localhost/api/assistant', chatBody))).status).toBe(500);
    restore();
    expect(recorded).toEqual([{ bridgeSecret: 'bridge', source: 'assistant', inputTokens: 1_000, outputTokens: 50 }]);
  });

  it('runs a clicked action as the signed-in user, and only proposable tools', async () => {
    asTester();
    const ok = await action(
      makeJsonRequest('http://localhost/api/assistant/action', {
        tool: 'update_job_application_status',
        input: { id: 'job_1', status: 'applied' },
      }),
    );
    expect(ok.status).toBe(200);
    expect((await ok.json()).meta).toMatchObject({ id: 'job_1' });
    expect(executeUserTool).toHaveBeenCalledWith('user_1', 'update_job_application_status', {
      id: 'job_1',
      status: 'applied',
    });

    const denied = await action(
      makeJsonRequest('http://localhost/api/assistant/action', { tool: 'drop_all_users', input: {} }),
    );
    expect(denied.status).toBe(400);
    expect(executeUserTool).toHaveBeenCalledTimes(1);
  });

  it('runs any user MCP tool the user clicked, Mi CV included, and offers its follow-ups', async () => {
    asTester();
    executeUserTool.mockResolvedValueOnce({
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify({
            jobId: 'j1',
            status: 'completed',
            documentId: 'doc1',
            target: 'summary',
            proposals: [{ text: 'Backend engineer, 6 years.', rationale: 'r' }],
            nextTool: 'set_resume_document_field',
          }),
        },
      ],
    });

    const res = await action(
      makeJsonRequest('http://localhost/api/assistant/action', { tool: 'get_ai_job_result', input: { jobId: 'j1' } }),
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.meta).toMatchObject({ documentId: 'doc1' });
    expect(body.choices).toEqual([
      {
        tool: 'set_resume_document_field',
        input: { id: 'doc1', target: 'summary', text: 'Backend engineer, 6 years.', source: 'ai' },
        preview: 'Backend engineer, 6 years.',
      },
    ]);

    const del = await action(
      makeJsonRequest('http://localhost/api/assistant/action', {
        tool: 'delete_resume_document',
        input: { id: 'doc1' },
      }),
    );
    expect(del.status).toBe(200);
    expect(executeUserTool).toHaveBeenLastCalledWith('user_1', 'delete_resume_document', { id: 'doc1' });
  });

  it('returns tool text with the user contact details hidden, as it goes back to the model', async () => {
    asTester();
    executeUserTool.mockResolvedValueOnce({
      content: [
        {
          type: 'text' as const,
          text: JSON.stringify({ id: 'doc1', header: { name: 'Laura', email: 'laura@example.com' } }),
        },
      ],
    });

    const res = await action(
      makeJsonRequest('http://localhost/api/assistant/action', {
        tool: 'duplicate_resume_document',
        input: { id: 'doc1' },
      }),
    );

    const body = await res.json();
    expect(body.text).not.toContain('laura@example.com');
    expect(body.text).toContain('[email]');
    expect(body.meta).toMatchObject({ id: 'doc1' });
  });

  it('tells the model which page and document the user is on, and gives it the Mi CV reads', async () => {
    asTester();
    mockConvexQuery('assistant:getMyState', emptyState);
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ id: 'r1', output_text: 'Vale.', output: [] }), { status: 200 }),
    );

    await chat(
      makeJsonRequest('http://localhost/api/assistant', { ...chatBody, page: { pathname: '/resume-builder/doc1' } }),
    );

    const sent = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(sent.instructions).toContain('editing their Mi CV document doc1');
    const names = (sent.tools as Array<{ name: string }>).map((tool) => tool.name);
    expect(names).toEqual(
      expect.arrayContaining(['get_resume_document', 'list_my_resume_documents', 'propose_action']),
    );
    expect(names).not.toContain('set_resume_document_field');
  });
});

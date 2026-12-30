// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

// All state used inside vi.mock() factories must be hoisted, because Vitest
// hoists vi.mock() calls to run BEFORE regular top-level code.
const { state } = vi.hoisted(() => ({
  state: {
    queryResult: null as unknown,
    mutationResults: [] as unknown[],
    mutationCalls: [] as Array<{ fn: unknown; args: unknown }>,
  },
}));

vi.mock('@/lib/convex-client', () => ({
  getConvexClient: () => ({
    mutation: async (fn: unknown, args: unknown) => {
      state.mutationCalls.push({ fn, args });
      const result = state.mutationResults.shift();
      if (result instanceof Error) throw result;
      return result ?? { allowed: true };
    },
    query: async () => state.queryResult,
  }),
}));

import { POST } from '@/app/api/send-resource/route';

const URL = 'http://localhost:3000/api/send-resource';

function makeReq(body: Record<string, unknown>): NextRequest {
  return new NextRequest(URL, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'x-forwarded-for': '1.2.3.4' },
  });
}

// Kept local: integration-helpers registers top-level vi.mock calls for @/lib/convex-client and @/lib/server/convex-auth-client that replace this file's own convex-client mock when imported before the route.
function silenceConsoleError(): () => void {
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
  return () => spy.mockRestore();
}

describe('POST /api/send-resource', () => {
  let restore: () => void;

  beforeEach(() => {
    // Public query exposes no URL; only the bridge-gated recordDownload returns it.
    state.queryResult = { _id: 'res_123', slug: 'cv-template', hidden: false };
    // rate-limit → recordDownload → newsletter.subscribe
    state.mutationResults = [{ allowed: true }, 'https://storage.example.com/file.pdf', { success: true }];
    state.mutationCalls = [];
    restore = silenceConsoleError();
  });

  afterEach(() => restore());

  it('returns 400 for missing slug', async () => {
    const res = await POST(makeReq({ email: 'alice@example.com' }));
    expect(res.status).toBe(400);
  });

  it('returns 400 for invalid email', async () => {
    const res = await POST(makeReq({ slug: 'cv-template', email: 'bad' }));
    expect(res.status).toBe(400);
  });

  it('returns 404 when resource is not found', async () => {
    state.queryResult = null;
    const res = await POST(makeReq({ slug: 'missing-resource', email: 'alice@example.com' }));
    expect(res.status).toBe(404);
    const data = await res.json();
    expect(data.success).toBe(false);
    expect(data.error).toBe('Recurso no encontrado');
  });

  it('returns 404 when the gated download yields no URL', async () => {
    // Mock shifts with `?? { allowed: true }`, so use '' (falsy, non-nullish) for "no URL".
    state.mutationResults = [{ allowed: true }, '', { success: true }];
    const res = await POST(makeReq({ slug: 'cv-template', email: 'alice@example.com' }));
    expect(res.status).toBe(404);
  });

  it('returns 404 for hidden resources', async () => {
    state.queryResult = { _id: 'res_1', slug: 'cv-template', hidden: true };
    const res = await POST(makeReq({ slug: 'cv-template', email: 'alice@example.com' }));
    expect(res.status).toBe(404);
    expect(state.mutationCalls).toHaveLength(1); // rate limit only
  });

  it('returns 429 when rate limit exceeded', async () => {
    state.mutationResults = [{ allowed: false }];
    const res = await POST(makeReq({ slug: 'cv-template', email: 'alice@example.com' }));
    expect(res.status).toBe(429);
  });

  it('returns the fileUrl and records the download without subscribing anyone', async () => {
    const res = await POST(makeReq({ slug: 'cv-template', email: 'alice@example.com' }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.data.fileUrl).toBe('https://storage.example.com/file.pdf');
    // rate-limit + recordDownload only: no newsletter.subscribe without the ticked box
    expect(state.mutationCalls).toHaveLength(2);
    expect(state.mutationCalls[1].args).toMatchObject({ slug: 'cv-template', email: 'alice@example.com' });
    expect(state.mutationCalls[1].args).toHaveProperty('bridgeSecret');
    expect(data.data.confirmationEmailSent).toBe(false);
  });

  it('asks a visitor who ticked the newsletter box to confirm, never activating them', async () => {
    const res = await POST(
      makeReq({ slug: 'cv-template', email: 'alice@example.com', locale: 'fr', newsletterOptIn: true }),
    );
    expect(res.status).toBe(200);
    expect(state.mutationCalls).toHaveLength(3);
    expect(state.mutationCalls[2].args).toEqual({
      bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET,
      email: 'alice@example.com',
      locale: 'fr',
      source: 'resource',
    });
  });

  it('reports a confirmation email only when subscribe actually queued one', async () => {
    const optIn = { slug: 'cv-template', email: 'alice@example.com', newsletterOptIn: true };
    const cases: Array<[unknown, boolean]> = [
      [{ success: true, alreadySubscribed: false, pendingConfirmation: true }, true],
      [{ success: true, alreadySubscribed: true, pendingConfirmation: false }, false],
      [new Error('subscribe failed'), false],
    ];
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const [subscribeResult, expected] of cases) {
      state.mutationResults = [{ allowed: true }, 'https://storage.example.com/file.pdf', subscribeResult];
      const res = await POST(makeReq(optIn));
      expect(res.status).toBe(200);
      expect((await res.json()).data.confirmationEmailSent).toBe(expected);
    }
    warn.mockRestore();
  });
});

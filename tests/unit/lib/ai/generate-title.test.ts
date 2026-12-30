// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateSessionTitle } from '@/lib/ai/generate-title';
import { MODELS_BY_TIER } from '@/lib/constants/ai-models';

/**
 * Session titles are cosmetic, so the contract is narrow and absolute: return a
 * clean title or null, and never throw into the caller. The port off the Anthropic
 * SDK is where that could quietly break, so these tests cover both providers and
 * every failure shape rather than only the happy path.
 */

const CONTEXT = { brutalityLevel: 'brutal', overallScore: 41, targetRole: 'Data Analyst' };

function stubFetch(handler: (url: string, init: { body: string }) => unknown) {
  const mock = vi.fn(async (url: string, init: { body: string }) => handler(String(url), init));
  vi.stubGlobal('fetch', mock);
  return mock;
}

function ok(body: Record<string, unknown>) {
  return { ok: true, status: 200, json: async () => body };
}

function replyWithTitle(title: string) {
  return ok({ output_text: title });
}

describe('generateSessionTitle', () => {
  beforeEach(() => {
    process.env.OPENAI_API_KEY = 'openai-test-key';
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    delete process.env.OPENAI_API_KEY;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('returns the title, stripped of surrounding quotes', async () => {
    stubFetch(() => replyWithTitle('  "CV sin logros medibles"  '));

    expect(await generateSessionTitle('cvRoast', CONTEXT)).toBe('CV sin logros medibles');
  });

  it('caps the title at 60 characters', async () => {
    stubFetch(() => replyWithTitle('x'.repeat(120)));

    expect((await generateSessionTitle('cvRoast', CONTEXT))!.length).toBe(60);
  });

  it('runs on the cheap tier, whichever model that is', async () => {
    const mock = stubFetch(() => replyWithTitle('Un título'));

    await generateSessionTitle('cvRoast', CONTEXT);

    const sent = JSON.parse(mock.mock.calls[0][1].body) as { model: string };
    expect(sent.model).toBe(MODELS_BY_TIER.haiku);
  });

  it('asks in the requested locale', async () => {
    const mock = stubFetch(() => replyWithTitle('A title'));

    await generateSessionTitle('salary', { role: 'Analyst' }, 'en');

    expect(mock.mock.calls[0][1].body).toContain('copywriter for TopTech');
  });

  it('returns null instead of throwing when the provider errors', async () => {
    stubFetch(() => ok({ error: { message: 'rate limited' } }));

    expect(await generateSessionTitle('cvRoast', CONTEXT)).toBeNull();
  });

  it('returns null instead of throwing when the transport fails', async () => {
    stubFetch(() => {
      throw new Error('network down');
    });

    expect(await generateSessionTitle('cvRoast', CONTEXT)).toBeNull();
  });

  it('returns null when the reply carries no text', async () => {
    stubFetch(() => ok({}));

    expect(await generateSessionTitle('cvRoast', CONTEXT)).toBeNull();
  });

  it('returns null when the model replies with nothing but quotes', async () => {
    stubFetch(() => replyWithTitle('""'));

    expect(await generateSessionTitle('cvRoast', CONTEXT)).toBeNull();
  });

  it('returns null when the key is missing rather than surfacing the error', async () => {
    delete process.env.OPENAI_API_KEY;
    stubFetch(() => replyWithTitle('never reached'));

    expect(await generateSessionTitle('cvRoast', CONTEXT)).toBeNull();
  });
});

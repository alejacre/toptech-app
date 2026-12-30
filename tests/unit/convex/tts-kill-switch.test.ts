// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';

/** A gpt-audio-1.5 reply whose transcript is the question it was asked to read. */
function readsVerbatim(init: RequestInit): Response {
  const body = JSON.parse(String(init.body)) as { messages: Array<{ role: string; content: string }> };
  const question = body.messages.find((message) => message.role === 'user')?.content ?? '';
  return new Response(JSON.stringify({ choices: [{ message: { audio: { data: 'AQID', transcript: question } } }] }), {
    status: 200,
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** With the kill switch on, a TTS cache miss is not synthesized or charged to the daily cap. */
describe('tts.synthesizeQuestion kill switch', () => {
  it('refuses a cache miss without calling OpenAI or spending the daily TTS allowance', async () => {
    vi.stubEnv('AI_DISABLED', 'true');
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'tts@test.com' }));

    await expect(
      t.withIdentity({ subject: userId as string }).action(api.tts.synthesizeQuestion, {
        question: '¿Por qué quieres este puesto?',
        locale: 'es',
      }),
    ).rejects.toThrow('AI_DISABLED');

    expect(fetchMock).not.toHaveBeenCalled();
    // The daily TTS counter lives in ipRateLimits, keyed by user id.
    const counters = await t.run((ctx) => ctx.db.query('ipRateLimits').collect());
    expect(counters).toEqual([]);
  });
});

describe('tts.synthesizeQuestion cost guards', () => {
  it('refuses a blocked account before calling OpenAI or opening a daily counter', async () => {
    vi.stubEnv('AI_DISABLED', '');
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const t = makeConvexTest();
    const userId = await t.run(async (ctx) => {
      const id = await ctx.db.insert('users', { email: 'blocked-tts@example.com' });
      await ctx.db.insert('userLimits', { userId: id, isBlocked: true, updatedAt: 0 });
      return id;
    });

    await expect(
      t.withIdentity({ subject: userId as string }).action(api.tts.synthesizeQuestion, {
        question: 'Placeholder question one?',
        locale: 'es',
      }),
    ).rejects.toThrow('TTS daily limit reached');

    expect(fetchMock).not.toHaveBeenCalled();
    expect(await t.run((ctx) => ctx.db.query('ipRateLimits').collect())).toEqual([]);
  });

  it('plays a cached question with the allowance spent and refuses a miss before OpenAI', async () => {
    vi.stubEnv('AI_DISABLED', '');
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => readsVerbatim(init));
    vi.stubGlobal('fetch', fetchMock);
    const t = makeConvexTest();
    const userId = await t.run(async (ctx) => {
      const id = await ctx.db.insert('users', { email: 'tts-cap@example.com' });
      // 99 of the 100 daily syntheses already spent.
      await ctx.db.insert('ipRateLimits', { ip: id, endpoint: 'tts:synthesize', count: 99, windowStart: Date.now() });
      return id;
    });
    const asUser = t.withIdentity({ subject: userId as string });
    const cachedQuestion = { question: 'Placeholder question two?', locale: 'es' };

    // The last allowed synthesis fills the cache...
    await expect(asUser.action(api.tts.synthesizeQuestion, cachedQuestion)).resolves.toMatchObject({ cached: false });
    // ...and replaying it costs nothing, so it still plays at the cap.
    const replay = await asUser.action(api.tts.synthesizeQuestion, cachedQuestion);
    expect(replay).toEqual({ url: expect.any(String), cached: true });
    await expect(
      asUser.action(api.tts.synthesizeQuestion, { question: 'Placeholder question three?', locale: 'es' }),
    ).rejects.toThrow('TTS daily limit reached');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const counters = await t.run((ctx) => ctx.db.query('ipRateLimits').collect());
    expect(counters).toEqual([expect.objectContaining({ ip: userId, endpoint: 'tts:synthesize', count: 100 })]);
  });
});

describe('ttsQueries.recordAndCheckTtsUsage', () => {
  const NOW = Date.UTC(2026, 9, 1, 12, 0, 0);
  const DAY_MS = 24 * 60 * 60 * 1000;

  afterEach(() => {
    vi.useRealTimers();
  });

  it('allows 100 syntheses per user per day and reopens the window after 24 h', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const t = makeConvexTest();
    const [first, second] = await t.run(async (ctx) => [
      await ctx.db.insert('users', { email: 'tts-a@example.com' }),
      await ctx.db.insert('users', { email: 'tts-b@example.com' }),
    ]);
    const record = (userId: typeof first) => t.mutation(internal.ttsQueries.recordAndCheckTtsUsage, { userId });

    for (let i = 0; i < 100; i++) {
      expect(await record(first)).toEqual({ allowed: true });
    }
    expect(await record(first)).toEqual({ allowed: false });
    // The cap is per user: another account still has its own allowance.
    expect(await record(second)).toEqual({ allowed: true });

    vi.setSystemTime(NOW + DAY_MS + 1);
    expect(await record(first)).toEqual({ allowed: true });
    const rows = await t.run((ctx) =>
      ctx.db
        .query('ipRateLimits')
        .withIndex('by_ip_endpoint', (q) => q.eq('ip', first).eq('endpoint', 'tts:synthesize'))
        .collect(),
    );
    // One row per user, reset in place to a fresh window.
    expect(rows).toEqual([expect.objectContaining({ count: 1, windowStart: NOW + DAY_MS + 1 })]);
  });
});

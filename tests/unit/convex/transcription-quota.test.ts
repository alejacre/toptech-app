// @vitest-environment node
import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import {
  TRANSCRIPTION_CALLS_PER_MINUTE,
  TRANSCRIPTION_DAILY_CALLS,
  TRANSCRIPTION_DAILY_SECONDS,
  TRANSCRIPTION_MAX_SECONDS,
} from '../../../convex/lib/transcriptionLimits';
import { makeConvexTest } from '../_convex-test-setup';

type T = ReturnType<typeof makeConvexTest>;

/** A recorded answer as the browser uploads it (convex-test does not keep Content-Type). */
async function uploadAudio(t: T, bytes = 'opus bytes', contentType = 'audio/webm'): Promise<Id<'_storage'>> {
  return t.run(async (ctx) => {
    const id = await ctx.storage.store(new NodeBlob([bytes], { type: contentType }) as unknown as Blob);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- system metadata patch, test only
    await (ctx.db as any).patch(id, { contentType });
    return id;
  });
}

async function seedUser(t: T, fields: Record<string, unknown> = {}) {
  const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'voice@example.com', ...fields }));
  return { userId, asUser: t.withIdentity({ subject: userId as string }) };
}

async function windowCount(t: T, userId: Id<'users'>, endpoint: string): Promise<number | undefined> {
  const row = await t.run((ctx) =>
    ctx.db
      .query('ipRateLimits')
      .withIndex('by_ip_endpoint', (q) => q.eq('ip', userId.toString()).eq('endpoint', endpoint))
      .first(),
  );
  return row?.count;
}

let whisperCalls = 0;

beforeEach(() => {
  whisperCalls = 0;
  vi.stubEnv('OPENAI_API_KEY', 'test-key');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url.includes('/api/storage/'))
        return new Response(new NodeBlob(['opus bytes'], { type: 'audio/webm' }) as Blob);
      whisperCalls += 1;
      // gpt-transcribe's json format: text plus the billed duration, no segments.
      return new Response(
        JSON.stringify({ text: 'Hola, soy ingeniera.', usage: { type: 'duration', seconds: 42.2 } }),
        {
          status: 200,
        },
      );
    }),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('transcription.transcribeAudio', () => {
  it('rejects anonymous callers before any OpenAI call', async () => {
    const t = makeConvexTest();
    const storageId = await uploadAudio(t);
    await expect(
      t.action(api.transcription.transcribeAudio, { storageId, locale: 'es', durationSeconds: 10 }),
    ).rejects.toThrow(/Not authenticated/);
    expect(whisperCalls).toBe(0);
  });

  it('transcribes once per blob and meters the duration OpenAI reports', async () => {
    const t = makeConvexTest();
    const { userId, asUser } = await seedUser(t);
    const storageId = await uploadAudio(t);

    const result = await asUser.action(api.transcription.transcribeAudio, {
      storageId,
      locale: 'es',
      durationSeconds: 40,
    });
    expect(result.transcript).toBe('Hola, soy ingeniera.');
    expect(await windowCount(t, userId, 'whisper:calls')).toBe(1);
    expect(await windowCount(t, userId, 'whisper:seconds')).toBe(43);

    // The audio is gone, so the same blob can never be paid for again.
    await expect(
      asUser.action(api.transcription.transcribeAudio, { storageId, locale: 'es', durationSeconds: 40 }),
    ).rejects.toThrow(/invalid_audio/);
    expect(whisperCalls).toBe(1);
  });

  it('deletes the recorded audio and its ownership claim once transcribed', async () => {
    const t = makeConvexTest();
    const { asUser } = await seedUser(t);
    const storageId = await uploadAudio(t);

    await asUser.action(api.transcription.transcribeAudio, { storageId, locale: 'es', durationSeconds: 40 });

    expect(await t.run((ctx) => ctx.db.system.get(storageId))).toBeNull();
    expect(await t.run((ctx) => ctx.db.query('audioOwners').collect())).toEqual([]);
  });

  it('returns the reserved seconds and allows a retry when the transcription fails', async () => {
    const t = makeConvexTest();
    const { userId, asUser } = await seedUser(t);
    const storageId = await uploadAudio(t);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.includes('/api/storage/')
          ? new Response(new NodeBlob(['opus bytes']) as Blob)
          : new Response('upstream down', { status: 503 }),
      ),
    );

    await expect(
      asUser.action(api.transcription.transcribeAudio, { storageId, locale: 'es', durationSeconds: 30 }),
    ).rejects.toThrow(/Transcription failed/);
    expect(await windowCount(t, userId, 'whisper:seconds')).toBe(0);
    expect(await windowCount(t, userId, 'whisper:calls')).toBe(1);
    const owner = await t.run((ctx) =>
      ctx.db
        .query('audioOwners')
        .withIndex('by_storage', (q) => q.eq('storageId', storageId))
        .first(),
    );
    expect(owner?.transcribedAt).toBeUndefined();
  });
});

describe('transcriptionUsage.reserve', () => {
  async function reserve(t: T, userId: Id<'users'>, storageId: Id<'_storage'>, declaredSeconds = 30) {
    return t.mutation(internal.transcriptionUsage.reserve, { userId, storageId, declaredSeconds });
  }

  it('refuses answers longer than the cap, or blobs too big for their declared length', async () => {
    const t = makeConvexTest();
    const { userId } = await seedUser(t);
    const storageId = await uploadAudio(t);
    await expect(reserve(t, userId, storageId, TRANSCRIPTION_MAX_SECONDS + 1)).rejects.toThrow(/too_long/);

    const big = await uploadAudio(t, 'x'.repeat(200 * 1024));
    await expect(reserve(t, userId, big, 1)).rejects.toThrow(/too_long/);
    // A refusal writes nothing: no claim, no counted call.
    expect(await windowCount(t, userId, 'whisper:calls')).toBeUndefined();
  });

  it('refuses non-audio blobs, another user’s audio and blocked accounts', async () => {
    const t = makeConvexTest();
    const { userId } = await seedUser(t);
    const other = await t.run((ctx) => ctx.db.insert('users', { email: 'other@example.com' }));

    const pdf = await uploadAudio(t, 'pdf', 'application/pdf');
    await expect(reserve(t, userId, pdf)).rejects.toThrow(/invalid_audio/);

    const theirs = await uploadAudio(t);
    await reserve(t, other, theirs);
    await expect(reserve(t, userId, theirs)).rejects.toThrow(/not_owner/);

    await t.run((ctx) => ctx.db.insert('userLimits', { userId, isBlocked: true, updatedAt: Date.now() }));
    await expect(reserve(t, userId, await uploadAudio(t))).rejects.toThrow(/blocked/);
  });

  it('refuses blobs older than the upload claim window', async () => {
    vi.useFakeTimers();
    const t = makeConvexTest();
    const { userId } = await seedUser(t);
    const storageId = await uploadAudio(t);
    vi.advanceTimersByTime(31 * 60 * 1000);
    await expect(reserve(t, userId, storageId)).rejects.toThrow(/invalid_audio/);
  });

  it('applies the per-minute burst limit to admins too', async () => {
    const t = makeConvexTest();
    const { userId } = await seedUser(t, { isAdmin: true, isTester: true });
    for (let i = 0; i < TRANSCRIPTION_CALLS_PER_MINUTE; i++) await reserve(t, userId, await uploadAudio(t), 5);
    await expect(reserve(t, userId, await uploadAudio(t), 5)).rejects.toThrow(/rate_limited/);
  });

  it('caps daily calls and daily audio minutes', async () => {
    vi.useFakeTimers();
    const t = makeConvexTest();
    const { userId } = await seedUser(t);
    for (let i = 0; i < TRANSCRIPTION_DAILY_CALLS; i++) {
      await reserve(t, userId, await uploadAudio(t), 1);
      vi.advanceTimersByTime(20 * 1000); // stay under the burst limit
    }
    await expect(reserve(t, userId, await uploadAudio(t), 1)).rejects.toThrow(/daily_calls/);

    const t2 = makeConvexTest();
    const { userId: heavy } = await seedUser(t2);
    const perCall = TRANSCRIPTION_MAX_SECONDS;
    for (let used = 0; used + perCall <= TRANSCRIPTION_DAILY_SECONDS; used += perCall) {
      await reserve(t2, heavy, await uploadAudio(t2), perCall);
      vi.advanceTimersByTime(20 * 1000);
    }
    await expect(reserve(t2, heavy, await uploadAudio(t2), perCall)).rejects.toThrow(/daily_minutes/);
  });
});

describe('mockInterviews.generateAudioUploadUrl', () => {
  it('requires a session and caps upload URLs per user per day', async () => {
    const t = makeConvexTest();
    await expect(t.mutation(api.mockInterviews.generateAudioUploadUrl, {})).rejects.toThrow(/Not authenticated/);
    const { asUser } = await seedUser(t);
    for (let i = 0; i < 60; i++) await asUser.mutation(api.mockInterviews.generateAudioUploadUrl, {});
    await expect(asUser.mutation(api.mockInterviews.generateAudioUploadUrl, {})).rejects.toThrow(/Upload limit/);
  });
});

describe('audioOwnership.purgeStaleAudio', () => {
  it('deletes recorded answers too old to retry and keeps fresh ones and eval samples', async () => {
    vi.useFakeTimers();
    const t = makeConvexTest();
    const { userId } = await seedUser(t);
    const claim = (storageId: Id<'_storage'>, ageMs: number) =>
      t.run((ctx) => ctx.db.insert('audioOwners', { storageId, userId, createdAt: Date.now() - ageMs }));

    const leftover = await uploadAudio(t);
    await claim(leftover, 3 * 60 * 60 * 1000);
    const fresh = await uploadAudio(t);
    await claim(fresh, 5 * 60 * 1000);
    const evalSample = await uploadAudio(t);
    await claim(evalSample, 3 * 60 * 60 * 1000);
    await t.run((ctx) =>
      ctx.db.insert('asrEvalSamples', {
        label: 'Synthetic sample',
        locale: 'es',
        audioStorageId: evalSample,
        groundTruthTranscript: 'Synthetic transcript',
        createdAt: Date.now(),
      }),
    );

    const dryRun = await t.mutation(internal.audioOwnership.purgeStaleAudio, { dryRun: true });
    expect(dryRun).toMatchObject({ dryRun: true, deletedFiles: 1, deletedClaims: 2 });
    expect(await t.run((ctx) => ctx.db.system.get(leftover))).not.toBeNull();

    const result = await t.mutation(internal.audioOwnership.purgeStaleAudio, {});
    expect(result).toMatchObject({ dryRun: false, deletedFiles: 1, deletedClaims: 2 });
    expect(await t.run((ctx) => ctx.db.system.get(leftover))).toBeNull();
    expect(await t.run((ctx) => ctx.db.system.get(fresh))).not.toBeNull();
    expect(await t.run((ctx) => ctx.db.system.get(evalSample))).not.toBeNull();
    const remaining = await t.run((ctx) => ctx.db.query('audioOwners').collect());
    expect(remaining.map((row) => row.storageId)).toEqual([fresh]);
  });

  it('chains pages until every leftover is gone', async () => {
    vi.useFakeTimers();
    const t = makeConvexTest();
    const { userId } = await seedUser(t);
    for (let i = 0; i < 130; i++) {
      const storageId = await uploadAudio(t);
      await t.run((ctx) =>
        ctx.db.insert('audioOwners', { storageId, userId, createdAt: Date.now() - 3 * 60 * 60 * 1000 }),
      );
    }

    expect(await t.mutation(internal.audioOwnership.purgeStaleAudio, {})).toMatchObject({ isDone: false });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    expect(await t.run((ctx) => ctx.db.query('audioOwners').collect())).toEqual([]);
    expect(await t.run((ctx) => ctx.db.system.query('_storage').collect())).toEqual([]);
  });
});

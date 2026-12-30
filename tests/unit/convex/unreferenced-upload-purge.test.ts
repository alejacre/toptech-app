// @vitest-environment node
import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { TRANSCRIPTION_MAX_SECONDS } from '../../../convex/lib/transcriptionLimits';
import { makeConvexTest } from '../_convex-test-setup';
import { OTHER_UPLOAD_PURGE_SETTING } from '../../../convex/cleanup';

type T = ReturnType<typeof makeConvexTest>;

const T0 = new Date('2026-10-20T08:00:00Z').getTime();
const HOUR = 60 * 60 * 1000;

/** A blob as the browser uploads it (convex-test does not keep Content-Type). */
async function upload(t: T, contentType = 'audio/webm'): Promise<Id<'_storage'>> {
  return t.run(async (ctx) => {
    const id = await ctx.storage.store(new NodeBlob(['bytes'], { type: contentType }) as unknown as Blob);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- system metadata patch, test only
    await (ctx.db as any).patch(id, { contentType });
    return id;
  });
}

const exists = (t: T, id: Id<'_storage'>) => t.run(async (ctx) => (await ctx.db.system.get(id)) !== null);

afterEach(() => {
  vi.useRealTimers();
});

describe('cleanup.purgeUnreferencedUploads', () => {
  it('deletes recorded answers nobody claimed and keeps every referenced or fresh blob', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const t = makeConvexTest();
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'voice@example.com' }));

    // Uploaded, then the transcription reserve refused it: the refusal rolls back, so no claim exists.
    const refused = await upload(t);
    await expect(
      t.mutation(internal.transcriptionUsage.reserve, {
        userId,
        storageId: refused,
        declaredSeconds: TRANSCRIPTION_MAX_SECONDS + 1,
      }),
    ).rejects.toThrow(/too_long/);
    // Uploaded, then the user closed the tab before transcribing.
    const abandoned = await upload(t);

    // Old audio blobs referenced from every table that can hold a storage id.
    const byTts = await upload(t, 'audio/mpeg');
    const byInterview = await upload(t);
    const byEval = await upload(t);
    const byClaim = await upload(t);
    const byResource = await upload(t, 'audio/mpeg');
    const byProfile = await upload(t);
    const byRoast = await upload(t);
    const byAiJob = await upload(t);
    // Not audio and only 2 h old at the purge: within the 24 h window for other uploads.
    const recentPdf = await upload(t, 'application/pdf');
    await t.run(async (ctx) => {
      await ctx.db.insert('ttsCache', {
        hash: 'h',
        audioStorageId: byTts,
        locale: 'es',
        voice: 'v',
        createdAt: Date.now(),
      });
      await ctx.db.insert('asrEvalSamples', {
        label: 'Synthetic sample',
        locale: 'es',
        audioStorageId: byEval,
        groundTruthTranscript: 'Synthetic transcript',
        createdAt: Date.now(),
      });
      await ctx.db.insert('audioOwners', { storageId: byClaim, userId, createdAt: Date.now() });
      await ctx.db.insert('resourceFiles', {
        slug: 'podcast',
        title: 'Podcast',
        description: 'Audio resource',
        category: 'audio',
        fileId: byResource,
        fileName: 'podcast.mp3',
        downloads: 0,
        createdAt: Date.now(),
      });
      await ctx.db.patch(userId, { profileImageId: byProfile });
      await ctx.db.insert('mockInterviews', {
        userId,
        company: 'general',
        question: 'Tell me about yourself.',
        questionCategory: 'general',
        userResponse: 'Synthetic response',
        responseMethod: 'voice',
        audioStorageId: byInterview,
        feedbackLevel: 'honest',
        analysis: {
          overallScore: 80,
          percentile: 'top 20%',
          verdict: 'Clear',
          contentAnalysis: { score: 80, relevance: 'good', depth: 'good', examples: 'good', feedback: [] },
          structureAnalysis: { score: 80, starMethod: 'good', clarity: 'good', flow: 'good', feedback: [] },
          impactAnalysis: { score: 80, metrics: 'good', results: 'good', learnings: 'good', feedback: [] },
          companyFitAnalysis: { score: 80, alignment: 'good', values: [], feedback: [] },
          improvements: [],
          improvedResponse: 'Synthetic improved response',
          actionItems: [],
        },
        createdAt: Date.now(),
      });
    });
    await t.run(async (ctx) => {
      await ctx.db.insert('cvRoasts', {
        userId,
        cvFileId: byRoast,
        cvContent: 'Synthetic CV',
        brutalityLevel: 'balanced',
        analysis: {
          atsScore: { score: 70, keywordsFound: [], keywordsMissing: [], formatIssues: [] },
          overallScore: 70,
          percentile: 'top 30%',
          sixSecondVerdict: 'Clear',
          sections: [{ name: 'Experience', score: 70, verdict: 'Relevant and concise' }],
          hardTruths: [],
          quickWins: [],
          recruiterPerspective: 'Solid',
        },
        createdAt: Date.now(),
      });
      await ctx.db.insert('aiJobs', {
        userId,
        type: 'linkedin',
        status: 'completed',
        systemPrompt: 'system',
        userMessage: '[]',
        toolDefinition: '{}',
        toolChoiceType: 'tool',
        model: 'gpt-5-mini',
        maxTokens: 100,
        temperature: 0,
        imageStorageIds: [byAiJob],
        createdAt: Date.now(),
      });
    });

    vi.setSystemTime(T0 + 2 * HOUR);
    const fresh = await upload(t);

    const dryRun = await t.action(internal.cleanup.purgeUnreferencedUploads, {});
    expect(dryRun).toMatchObject({ dryRun: true, candidateFiles: 2, deletedFiles: 0 });
    expect(await exists(t, refused)).toBe(true);

    const result = await t.action(internal.cleanup.purgeUnreferencedUploads, { dryRun: false });
    expect(result).toMatchObject({ dryRun: false, candidateFiles: 2, deletedFiles: 2 });

    expect(await exists(t, refused)).toBe(false);
    expect(await exists(t, abandoned)).toBe(false);
    for (const kept of [
      byTts,
      byInterview,
      byEval,
      byClaim,
      byResource,
      byProfile,
      byRoast,
      byAiJob,
      recentPdf,
      fresh,
    ]) {
      expect(await exists(t, kept)).toBe(true);
    }
  });

  async function seedOtherUploads(t: T) {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const userId = await t.run((ctx) => ctx.db.insert('users', { email: 'cv@example.com' }));
    // The CV Roast upload URL was used, but the file was never attached.
    const unattached = [
      await upload(t, 'application/pdf'),
      await upload(t, 'image/png'),
      await upload(t, 'application/zip'),
    ];
    const avatar = await upload(t, 'image/png');
    await t.run((ctx) => ctx.db.patch(userId, { profileImageId: avatar }));
    vi.setSystemTime(T0 + 23 * HOUR);
    const young = await upload(t, 'image/png');
    vi.setSystemTime(T0 + 25 * HOUR);
    return { userId, unattached, kept: [avatar, young] };
  }

  const enable = (t: T, value: unknown = true) =>
    t.run((ctx) => ctx.db.insert('settings', { key: OTHER_UPLOAD_PURGE_SETTING, value, updatedAt: Date.now() }));

  it('only reports unattached non-audio uploads while their deletion is not enabled', async () => {
    const t = makeConvexTest();
    const { unattached, kept } = await seedOtherUploads(t);
    // Anything but the exact value true keeps it off.
    await enable(t, 'true');

    const result = await t.action(internal.cleanup.purgeUnreferencedUploads, { dryRun: false });

    expect(result.otherUploads).toMatchObject({ enabled: false, candidateFiles: 3, deletedFiles: 0 });
    expect(result.otherUploads.manifest.map((file) => file.storageId).sort()).toEqual([...unattached].sort());
    for (const id of [...unattached, ...kept]) expect(await exists(t, id)).toBe(true);
  });

  it('deletes unattached non-audio uploads older than 24 hours once enabled, keeping referenced ones', async () => {
    const t = makeConvexTest();
    const { unattached, kept } = await seedOtherUploads(t);
    await enable(t);

    const dryRun = await t.action(internal.cleanup.purgeUnreferencedUploads, {});
    expect(dryRun.otherUploads).toMatchObject({ enabled: true, candidateFiles: 3, deletedFiles: 0 });
    for (const id of unattached) expect(await exists(t, id)).toBe(true);

    const result = await t.action(internal.cleanup.purgeUnreferencedUploads, { dryRun: false });

    expect(result.otherUploads).toMatchObject({ enabled: true, candidateFiles: 3, deletedFiles: 3 });
    for (const gone of unattached) expect(await exists(t, gone)).toBe(false);
    for (const id of kept) expect(await exists(t, id)).toBe(true);
  });

  it('refuses the non-audio deletion while a referenced file is missing, like cleanupOrphanedFiles', async () => {
    const t = makeConvexTest();
    const { unattached } = await seedOtherUploads(t);
    await enable(t);
    await t.run(async (ctx) => {
      const lost = await ctx.storage.store(new NodeBlob(['x'], { type: 'application/pdf' }) as unknown as Blob);
      const ownerId = await ctx.db.insert('users', { email: 'lost@example.com', profileImageId: lost });
      await ctx.storage.delete(lost);
      return ownerId;
    });

    const result = await t.action(internal.cleanup.purgeUnreferencedUploads, { dryRun: false });

    expect(result.otherUploads).toMatchObject({ blockedReason: 'missing_referenced_files', deletedFiles: 0 });
    for (const id of unattached) expect(await exists(t, id)).toBe(true);
  });

  it('keeps an unclaimed recording younger than one hour', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    const t = makeConvexTest();
    const recent = await upload(t);

    vi.setSystemTime(T0 + 59 * 60 * 1000);
    const result = await t.action(internal.cleanup.purgeUnreferencedUploads, { dryRun: false });
    expect(result).toMatchObject({ candidateFiles: 0, deletedFiles: 0 });
    expect(await exists(t, recent)).toBe(true);
  });
});

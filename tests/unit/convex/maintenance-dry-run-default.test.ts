// @vitest-environment node
import { Blob as NodeBlob } from 'node:buffer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { internal } from '../../../convex/_generated/api';
import schema from '../../../convex/schema';
import { makeConvexTest } from '../_convex-test-setup';
import { cvAnalysis } from '../../fixtures/ai-output/feature-rows';

/**
 * Maintenance and purge functions run by hand (`bunx convex run ... '{}'`)
 * must write nothing unless the caller passes `dryRun: false`. Each function
 * runs with its minimal arguments on a fixture where a real run does write
 * (the second test proves it), and every table plus `_storage` must be
 * byte-identical afterwards.
 *
 * Not covered: `cleanup.purgeUnreferencedUploads` always deletes stale audio
 * (its non-audio deletion is gated by a setting, see its own tests).
 */

type T = ReturnType<typeof makeConvexTest>;
const NOW = Date.UTC(2026, 11, 4, 12);

async function seed(t: T) {
  await t.run(async (ctx) => {
    const userId = await ctx.db.insert('users', { email: 'Maintenance.Person@Example.com' });
    const missingBlob = await ctx.storage.store(new NodeBlob(['gone'], { type: 'image/png' }) as unknown as Blob);
    const missingAudio = await ctx.storage.store(new NodeBlob(['gone'], { type: 'audio/mpeg' }) as unknown as Blob);
    await ctx.storage.delete(missingBlob);
    await ctx.storage.delete(missingAudio);
    await ctx.storage.store(new NodeBlob(['orphan'], { type: 'application/pdf' }) as unknown as Blob);
    await ctx.db.patch(userId, { profileImageId: missingBlob });
    const deletedJobId = await ctx.db.insert('jobApplications', {
      userId,
      company: 'Deleted',
      role: 'Engineer',
      status: 'saved',
      createdAt: NOW,
      updatedAt: NOW,
    });
    await ctx.db.delete(deletedJobId);
    // Written before jobApplicationDetails: its text waits for the details backfill.
    await ctx.db.insert('jobApplications', {
      userId,
      company: 'Legacy',
      role: 'Engineer',
      status: 'saved',
      notes: 'Synthetic notes',
      createdAt: NOW,
      updatedAt: NOW,
    });
    await ctx.db.insert('cvRoasts', {
      userId,
      cvContent: 'Synthetic',
      brutalityLevel: 'balanced',
      analysis: cvAnalysis,
      jobApplicationId: deletedJobId,
      createdAt: NOW,
    });
    await ctx.db.insert('ttsCache', {
      hash: 'h',
      audioStorageId: missingAudio,
      locale: 'es',
      voice: 'alloy',
      createdAt: 1,
    });
    await ctx.db.insert('tableCounts', { tableName: 'cvRoasts', count: 42, updatedAt: 1 });
    await ctx.db.insert('salaryAnalyses', {
      userId,
      formData: {
        role: 'Engineer',
        companyOrSector: 'Tech',
        location: 'Madrid',
        yearsExperience: '4',
        level: 'senior',
        workMode: 'hybrid',
      },
      analysis: {
        baseRange: { low: 1, median: 2, high: 3 },
        totalCompRange: { low: 1, high: 3 },
        byCompanyType: [],
        negotiationTips: [],
        marketContext: 'x',
        narrative: 'x',
        disclaimer: 'x',
      },
      createdAt: NOW,
    });
    await ctx.db.insert('authSessions', { userId, expirationTime: NOW - 1 });
    await ctx.db.insert('newsletterSubscribers', { email: 'erase@example.com', status: 'active', subscribedAt: 1 });
    await ctx.db.insert('newsletterSubscribers', { email: 'pending@example.com', status: 'pending', subscribedAt: 1 });
  });
}

async function snapshot(t: T) {
  return t.run(async (ctx) => {
    const tables: Record<string, unknown> = {};
    for (const name of Object.keys(schema.tables).sort()) {
      tables[name] = await ctx.db.query(name as keyof typeof schema.tables).collect();
    }
    tables._storage = await ctx.db.system.query('_storage').collect();
    return JSON.stringify(tables);
  });
}

/** Every hand-run maintenance entry point, called the way the runbook does with `'{}'`. */
const CALLS: Array<{ name: string; dryRun: (t: T, extra?: { dryRun: false }) => Promise<unknown> }> = [
  {
    name: 'backfillNormalizedEmails',
    dryRun: (t, x) => t.action(internal.dataMaintenance.backfillNormalizedEmails, { ...x }),
  },
  {
    name: 'backfillCanonicalEmailKeys',
    dryRun: (t, x) => t.action(internal.dataMaintenance.backfillCanonicalEmailKeys, { ...x }),
  },
  {
    name: 'repairDanglingJobApplicationReferences',
    dryRun: (t, x) =>
      t.mutation(internal.dataMaintenance.repairDanglingJobApplicationReferences, { tableName: 'cvRoasts', ...x }),
  },
  {
    name: 'repairMissingUserProfileImageReferences',
    dryRun: (t, x) => t.mutation(internal.dataMaintenance.repairMissingUserProfileImageReferences, { ...x }),
  },
  {
    name: 'repairMissingEphemeralStorageReferences',
    dryRun: (t, x) =>
      t.mutation(internal.dataMaintenance.repairMissingEphemeralStorageReferences, { tableName: 'ttsCache', ...x }),
  },
  {
    name: 'eraseNewsletterSubscriber',
    dryRun: (t, x) =>
      t.mutation(internal.dataMaintenance.eraseNewsletterSubscriber, { email: 'erase@example.com', ...x }),
  },
  {
    name: 'backfillSalaryContexts',
    dryRun: (t, x) => t.mutation(internal.salaryAnalyses.backfillSalaryContexts, { ...x }),
  },
  {
    name: 'backfillJobApplicationDetails',
    dryRun: (t, x) => t.mutation(internal.dataMaintenance.backfillJobApplicationDetails, { ...x }),
  },
  {
    name: 'tableCounts.reconcile',
    dryRun: (t, x) => t.mutation(internal.tableCounts.reconcile, { tableName: 'cvRoasts', ...x }),
  },
  { name: 'authRetention.purgeExpired', dryRun: (t, x) => t.mutation(internal.authRetention.purgeExpired, { ...x }) },
];

describe('maintenance functions default to dry-run', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it('write nothing when called with {}', async () => {
    const t = makeConvexTest();
    await seed(t);
    const before = await snapshot(t);
    for (const call of CALLS) await call.dryRun(t);
    await t.action(internal.cleanup.cleanupOrphanedFiles, {});
    await t.mutation(internal.newsletter.purgeUnconfirmedSubscribers, {});
    expect(await snapshot(t)).toBe(before);
  });

  it.each(CALLS)('$name does write on this fixture with dryRun: false', async (call) => {
    const t = makeConvexTest();
    await seed(t);
    const before = await snapshot(t);
    await call.dryRun(t, { dryRun: false });
    expect(await snapshot(t)).not.toBe(before);
  });
});

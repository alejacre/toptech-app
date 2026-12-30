// @vitest-environment node
import { describe, it, expect } from 'vitest';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import {
  PREP_PROBE_MAX_JOBS,
  PREP_TABLES,
  countFullyPreparedJobs,
  hasRunEveryPrepTool,
  loadPrepStepsByJob,
} from '../../../convex/lib/preparation';

/**
 * `checkAndAward` runs inside every feature save, so this counter must stay
 * O(user rows): one index scan per prep table, never one probe per job.
 */
type Row = { userId: Id<'users'>; jobApplicationId?: Id<'jobApplications'> };

function fakeCtx(userId: Id<'users'>, rowsByTable: Partial<Record<(typeof PREP_TABLES)[number], Row[]>>) {
  const scans: string[] = [];
  const ctx = {
    db: {
      query(table: (typeof PREP_TABLES)[number]) {
        scans.push(table);
        return {
          withIndex(index: string, build: (q: { eq: (field: string, value: unknown) => unknown }) => unknown) {
            expect(index).toBe('by_user');
            build({
              eq: (field, value) => {
                expect(field).toBe('userId');
                expect(value).toBe(userId);
                return {};
              },
            });
            return {
              collect: async () => rowsByTable[table] ?? [],
              first: async () => rowsByTable[table]?.[0] ?? null,
            };
          },
        };
      },
    },
  };
  return { ctx: ctx as unknown as Parameters<typeof countFullyPreparedJobs>[0], scans };
}

const job = (id: string) => ({ _id: id as Id<'jobApplications'> }) as Doc<'jobApplications'>;

describe('countFullyPreparedJobs', () => {
  const userId = 'user_1' as Id<'users'>;

  it('counts only jobs present in every prep table', async () => {
    const complete = 'job_a' as Id<'jobApplications'>;
    const partial = 'job_b' as Id<'jobApplications'>;
    const rows = Object.fromEntries(
      PREP_TABLES.map((table) => [
        table,
        table === 'coverLetters'
          ? [{ userId, jobApplicationId: complete }]
          : [
              { userId, jobApplicationId: complete },
              { userId, jobApplicationId: partial },
            ],
      ]),
    );
    const { ctx, scans } = fakeCtx(userId, rows);
    const count = await countFullyPreparedJobs(ctx, userId, [job(complete), job(partial)]);
    expect(count).toBe(1);
    // One scan per table regardless of how many jobs the user has.
    expect(scans.sort()).toEqual([...PREP_TABLES].sort());
  });

  it('accepts either a legacy generated resume or a Mi CV document for the resume step', async () => {
    const legacyJob = 'job_legacy' as Id<'jobApplications'>;
    const documentJob = 'job_doc' as Id<'jobApplications'>;
    const neither = 'job_none' as Id<'jobApplications'>;
    const all = [legacyJob, documentJob, neither].map((id) => ({ userId, jobApplicationId: id }));
    const rows = Object.fromEntries(
      PREP_TABLES.map((table) => [
        table,
        table === 'generatedResumes'
          ? [{ userId, jobApplicationId: legacyJob }]
          : table === 'resumeDocuments'
            ? [{ userId, jobApplicationId: documentJob }]
            : all,
      ]),
    );
    const { ctx } = fakeCtx(userId, rows);
    const count = await countFullyPreparedJobs(ctx, userId, [job(legacyJob), job(documentJob), job(neither)]);
    expect(count).toBe(2);
  });

  it('ignores artifacts saved without a job application', async () => {
    const linked = 'job_a' as Id<'jobApplications'>;
    const rows = Object.fromEntries(
      PREP_TABLES.map((table) => [table, [{ userId }, { userId, jobApplicationId: linked }]]),
    );
    const { ctx } = fakeCtx(userId, rows);
    expect(await countFullyPreparedJobs(ctx, userId, [job(linked)])).toBe(1);
  });

  it('reads nothing when the user has no job applications', async () => {
    const { ctx, scans } = fakeCtx(userId, {});
    expect(await countFullyPreparedJobs(ctx, userId, [])).toBe(0);
    expect(scans).toHaveLength(0);
  });
});

describe('hasRunEveryPrepTool', () => {
  const userId = 'user_1' as Id<'users'>;
  const everyTable = (skip?: string) =>
    Object.fromEntries(PREP_TABLES.filter((table) => table !== skip).map((table) => [table, [{ userId }]]));

  it('accepts either a legacy generated resume or a Mi CV document for the resume step', async () => {
    expect(await hasRunEveryPrepTool(fakeCtx(userId, everyTable('generatedResumes')).ctx, userId)).toBe(true);
    expect(await hasRunEveryPrepTool(fakeCtx(userId, everyTable('resumeDocuments')).ctx, userId)).toBe(true);
  });

  it('needs every other tool', async () => {
    expect(await hasRunEveryPrepTool(fakeCtx(userId, everyTable('salaryAnalyses')).ctx, userId)).toBe(false);
  });
});

describe('loadPrepStepsByJob', () => {
  const userId = 'user_1' as Id<'users'>;

  /** A db serving both indexes over the same rows, counting the rows it hands out. */
  function indexedCtx(rowsByTable: Partial<Record<(typeof PREP_TABLES)[number], Row[]>>) {
    const read = { rows: 0 };
    const db = {
      query(table: (typeof PREP_TABLES)[number]) {
        return {
          withIndex(index: string, build: (q: { eq: (field: string, value: unknown) => unknown }) => unknown) {
            let match: (row: Row) => boolean = () => false;
            build({
              eq: (field, value) => {
                match = (row) => (row as Record<string, unknown>)[field] === value;
                return {};
              },
            });
            expect(['by_user', 'by_jobApp']).toContain(index);
            const rows = (rowsByTable[table] ?? []).filter(match);
            return {
              collect: async () => {
                read.rows += rows.length;
                return rows;
              },
              first: async () => {
                if (rows.length > 0) read.rows += 1;
                return rows[0] ?? null;
              },
            };
          },
        };
      },
    };
    return { ctx: { db } as unknown as Parameters<typeof loadPrepStepsByJob>[0], read };
  }

  // A heavy user: many prep rows, few linked to the applications on screen.
  const onScreen = ['job_a', 'job_b'].map((id) => job(id));
  const heavy = Object.fromEntries(
    PREP_TABLES.map((table) => [
      table,
      [
        { userId, jobApplicationId: onScreen[0]._id },
        ...Array.from({ length: 40 }, () => ({ userId })),
        ...Array.from({ length: 20 }, (_, i) => ({ userId, jobApplicationId: `old_${i}` as Id<'jobApplications'> })),
      ],
    ]),
  );

  it('reads at most one row per application and table for the applications on screen', async () => {
    const { ctx, read } = indexedCtx(heavy);
    const steps = await loadPrepStepsByJob(ctx, userId, onScreen);
    expect(steps.get(onScreen[0]._id)).toEqual({
      cvRoast: true,
      coverLetter: true,
      salary: true,
      mockInterview: true,
      resume: true,
    });
    expect(Object.values(steps.get(onScreen[1]._id)!).every((done) => !done)).toBe(true);
    expect(read.rows).toBeLessThanOrEqual(onScreen.length * PREP_TABLES.length);
  });

  it('agrees with the full scan, which it falls back to past the on-screen bound', async () => {
    const many = Array.from({ length: PREP_PROBE_MAX_JOBS + 1 }, (_, i) => job(i === 0 ? 'job_a' : `job_${i}`));
    const probed = await loadPrepStepsByJob(indexedCtx(heavy).ctx, userId, many.slice(0, PREP_PROBE_MAX_JOBS));
    const { ctx, read } = indexedCtx(heavy);
    const scanned = await loadPrepStepsByJob(ctx, userId, many);
    expect(read.rows).toBe(PREP_TABLES.length * 61);
    for (const [id, steps] of probed) expect(scanned.get(id)).toEqual(steps);
  });
});

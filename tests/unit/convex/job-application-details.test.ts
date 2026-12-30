// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import { STOP_WRITING_LEGACY_DETAIL_FIELDS } from '../../../convex/lib/jobApplicationDetails';
import { makeConvexTest } from '../_convex-test-setup';

/**
 * Expand phase of `jobApplicationDetails` (docs/decisions/0016-job-application-details.md):
 * the write path writes the text to the details row (and, while the setting is
 * off, to the legacy fields too), readers fall back to the legacy fields, the
 * backfill copies old rows, and deletion and export cover the new table.
 */

type T = ReturnType<typeof makeConvexTest>;
const BRIDGE_SECRET = 'details-bridge';
const EMAIL = 'details.owner@example.com';

async function setup() {
  const t = makeConvexTest();
  const [me, other] = await t.run(async (ctx) => [
    await ctx.db.insert('users', { email: EMAIL, normalizedEmail: EMAIL }),
    await ctx.db.insert('users', { email: 'other@example.com', normalizedEmail: 'other@example.com' }),
  ]);
  return { t, me, other, asMe: t.withIdentity({ subject: me as string }) };
}

const detailsOf = (t: T, jobApplicationId: Id<'jobApplications'>) =>
  t.run((ctx) =>
    ctx.db
      .query('jobApplicationDetails')
      .withIndex('by_jobApplicationId_userId', (q) => q.eq('jobApplicationId', jobApplicationId))
      .collect(),
  );

const rowOf = (t: T, id: Id<'jobApplications'>) => t.run((ctx) => ctx.db.get(id));

function stopWritingLegacy(t: T, value: boolean) {
  return t.run((ctx) =>
    ctx.db.insert('settings', { key: STOP_WRITING_LEGACY_DETAIL_FIELDS, value, updatedAt: Date.now() }),
  );
}

/** A row as written before the details table existed: text on the application, no details row, no flag. */
function insertLegacy(t: T, userId: Id<'users'>, extra: Partial<Doc<'jobApplications'>> = {}) {
  return t.run((ctx) =>
    ctx.db.insert('jobApplications', {
      userId,
      company: 'Legacy',
      role: 'Engineer',
      status: 'saved',
      createdAt: 1,
      updatedAt: 1,
      ...extra,
    }),
  );
}

describe('dual write (setting off, the default)', () => {
  it('writes the text to the details row and keeps the legacy fields', async () => {
    const { t, me, asMe } = await setup();
    const id = await asMe.mutation(api.jobApplications.create, {
      company: 'Acme',
      role: 'PM',
      status: 'saved',
      jobDescription: '  Build the roadmap  ',
      notes: 'Ask about the team',
    });

    expect(await detailsOf(t, id)).toEqual([
      expect.objectContaining({ userId: me, jobDescription: 'Build the roadmap', notes: 'Ask about the team' }),
    ]);
    expect(await rowOf(t, id)).toMatchObject({
      jobDescription: 'Build the roadmap',
      notes: 'Ask about the team',
      hasJobDescription: true,
    });
  });

  it('keeps both copies in step through edits and clears', async () => {
    const { t, asMe } = await setup();
    const id = await asMe.mutation(api.jobApplications.create, {
      company: 'Acme',
      role: 'PM',
      status: 'saved',
      jobDescription: 'Original posting',
    });

    await asMe.mutation(api.jobApplications.update, { id, notes: 'Second round on Friday' });
    expect(await detailsOf(t, id)).toEqual([
      expect.objectContaining({ jobDescription: 'Original posting', notes: 'Second round on Friday' }),
    ]);

    await asMe.mutation(api.jobApplications.update, { id, clear: ['jobDescription'] });
    const [details] = await detailsOf(t, id);
    expect(details.jobDescription).toBeUndefined();
    expect(details.notes).toBe('Second round on Friday');
    const row = await rowOf(t, id);
    expect(row?.jobDescription).toBeUndefined();
    expect(row).toMatchObject({ notes: 'Second round on Friday', hasJobDescription: false });
  });

  it('creates no details row for an application without text, and leaves it alone on other edits', async () => {
    const { t, asMe } = await setup();
    const id = await asMe.mutation(api.jobApplications.create, { company: 'Acme', role: 'PM', status: 'saved' });
    await asMe.mutation(api.jobApplications.update, { id, location: 'Madrid' });
    await asMe.mutation(api.jobApplications.updateStatus, { id, status: 'applied' });

    expect(await detailsOf(t, id)).toEqual([]);
    expect((await rowOf(t, id))?.hasJobDescription).toBe(false);
  });
});

describe('stop writing the legacy fields (setting on)', () => {
  it('keeps the text only in the details row and still returns it to readers', async () => {
    const { t, asMe } = await setup();
    await stopWritingLegacy(t, true);
    const id = await asMe.mutation(api.jobApplications.create, {
      company: 'Acme',
      role: 'PM',
      status: 'saved',
      jobDescription: 'Posting text',
      notes: 'My notes',
    });

    const row = await rowOf(t, id);
    expect(row?.jobDescription).toBeUndefined();
    expect(row?.notes).toBeUndefined();
    expect(row?.hasJobDescription).toBe(true);
    expect(await asMe.query(api.jobApplications.getById, { id })).toMatchObject({
      jobDescription: 'Posting text',
      notes: 'My notes',
    });
    expect(await asMe.query(api.jobApplications.getMyRecent, {})).toEqual([
      expect.objectContaining({ _id: id, jobDescription: 'Posting text', notes: 'My notes' }),
    ]);
    expect((await asMe.query(api.applicationWorkspace.get, { id }))?.job.hasJobDescription).toBe(true);
  });

  it('moves the text of a row written before the backfill when it is edited', async () => {
    const { t, me, asMe } = await setup();
    await stopWritingLegacy(t, true);
    const id = await insertLegacy(t, me, { jobDescription: 'Old posting', notes: 'Old notes' });

    await asMe.mutation(api.jobApplications.update, { id, notes: 'New notes' });

    expect(await detailsOf(t, id)).toEqual([
      expect.objectContaining({ jobDescription: 'Old posting', notes: 'New notes' }),
    ]);
    const row = await rowOf(t, id);
    expect(row?.jobDescription).toBeUndefined();
    expect(row?.notes).toBeUndefined();
    expect(await asMe.query(api.jobApplications.getById, { id })).toMatchObject({
      jobDescription: 'Old posting',
      notes: 'New notes',
    });
  });

  it('writes both copies again once the setting goes back off', async () => {
    const { t, asMe } = await setup();
    await stopWritingLegacy(t, true);
    const id = await asMe.mutation(api.jobApplications.create, {
      company: 'Acme',
      role: 'PM',
      status: 'saved',
      notes: 'First',
    });
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query('settings')
        .withIndex('by_key', (q) => q.eq('key', STOP_WRITING_LEGACY_DETAIL_FIELDS))
        .unique();
      await ctx.db.patch(row!._id, { value: false });
    });

    await asMe.mutation(api.jobApplications.update, { id, notes: 'Second' });

    expect((await rowOf(t, id))?.notes).toBe('Second');
    expect((await detailsOf(t, id))[0].notes).toBe('Second');
  });
});

describe('reads fall back to the legacy fields', () => {
  it('returns the legacy text of a row with no details row', async () => {
    const { t, me, asMe } = await setup();
    const id = await insertLegacy(t, me, { jobDescription: 'Legacy posting', notes: 'Legacy notes' });

    expect(await asMe.query(api.jobApplications.getById, { id })).toMatchObject({
      jobDescription: 'Legacy posting',
      notes: 'Legacy notes',
    });
    expect((await asMe.query(api.applicationWorkspace.get, { id }))?.job.hasJobDescription).toBe(true);
    expect((await asMe.query(api.assistant.getMyState, {}))?.jobs[0].hasJobDescription).toBe(true);
  });

  it('prefers the details row over a stale legacy copy, cleared fields included', async () => {
    const { t, me, asMe } = await setup();
    const id = await insertLegacy(t, me, { jobDescription: 'Stale', notes: 'Stale notes', hasJobDescription: true });
    await t.run((ctx) =>
      ctx.db.insert('jobApplicationDetails', {
        userId: me,
        jobApplicationId: id,
        jobDescription: 'Fresh',
        updatedAt: 2,
      }),
    );

    const job = await asMe.query(api.jobApplications.getById, { id });
    expect(job?.jobDescription).toBe('Fresh');
    expect(job).not.toHaveProperty('notes');
  });

  it('ignores a details row of another account', async () => {
    const { t, me, other, asMe } = await setup();
    const id = await insertLegacy(t, me, { notes: 'Mine' });
    await t.run((ctx) =>
      ctx.db.insert('jobApplicationDetails', { userId: other, jobApplicationId: id, notes: 'Not mine', updatedAt: 2 }),
    );

    expect((await asMe.query(api.jobApplications.getById, { id }))?.notes).toBe('Mine');
  });
});

describe('backfillJobApplicationDetails', () => {
  async function runAll(t: T, dryRun: boolean) {
    const totals = { pages: 0, scanned: 0, eligible: 0, copied: 0, flagged: 0 };
    let cursor: string | undefined;
    for (;;) {
      const page = await t.mutation(internal.dataMaintenance.backfillJobApplicationDetails, { cursor, dryRun });
      totals.pages++;
      totals.scanned += page.scanned;
      totals.eligible += page.eligible;
      totals.copied += page.copied;
      totals.flagged += page.flagged;
      if (page.isDone) return totals;
      cursor = page.continueCursor;
    }
  }

  it('copies legacy text, flags every row, and finds nothing left on a rerun', async () => {
    const { t, me, other, asMe } = await setup();
    const withText = await insertLegacy(t, me, { jobDescription: 'Posting', notes: 'Notes' });
    const notesOnly = await insertLegacy(t, other, { notes: 'Only notes' });
    const noText = await insertLegacy(t, me);
    const current = await asMe.mutation(api.jobApplications.create, {
      company: 'New',
      role: 'PM',
      status: 'saved',
      jobDescription: 'Written by the new path',
    });

    const dry = await t.mutation(internal.dataMaintenance.backfillJobApplicationDetails, {});
    expect(dry).toMatchObject({ dryRun: true, scanned: 4, eligible: 3, copied: 0, flagged: 0 });
    expect(await detailsOf(t, withText)).toEqual([]);

    expect(await runAll(t, false)).toMatchObject({ scanned: 4, eligible: 3, copied: 2, flagged: 3 });
    expect(await detailsOf(t, withText)).toEqual([
      expect.objectContaining({ userId: me, jobDescription: 'Posting', notes: 'Notes' }),
    ]);
    expect(await detailsOf(t, notesOnly)).toEqual([expect.objectContaining({ userId: other, notes: 'Only notes' })]);
    expect(await detailsOf(t, noText)).toEqual([]);
    expect(await detailsOf(t, current)).toHaveLength(1);
    expect((await rowOf(t, withText))?.hasJobDescription).toBe(true);
    expect((await rowOf(t, notesOnly))?.hasJobDescription).toBe(false);
    expect((await rowOf(t, noText))?.hasJobDescription).toBe(false);
    // Copy only: the legacy text stays until the contract phase.
    expect((await rowOf(t, withText))?.jobDescription).toBe('Posting');

    expect(await runAll(t, false)).toMatchObject({ eligible: 0, copied: 0, flagged: 0 });
  });

  it('resumes after an interrupted run without copying a row twice', async () => {
    const { t, me } = await setup();
    await t.run(async (ctx) => {
      for (let i = 0; i < 130; i++) {
        await ctx.db.insert('jobApplications', {
          userId: me,
          company: `Company ${i}`,
          role: 'Engineer',
          status: 'saved',
          notes: `Notes ${i}`,
          createdAt: i,
          updatedAt: i,
        });
      }
    });

    // Only the first page runs, then the run stops.
    const first = await t.mutation(internal.dataMaintenance.backfillJobApplicationDetails, { dryRun: false });
    expect(first).toMatchObject({ isDone: false, scanned: 100, copied: 100 });

    // Resuming from its cursor copies the rest.
    const rest = await t.mutation(internal.dataMaintenance.backfillJobApplicationDetails, {
      cursor: first.continueCursor,
      dryRun: false,
    });
    expect(rest).toMatchObject({ isDone: true, scanned: 30, copied: 30 });

    // A rerun from the start (a lost cursor) finds nothing to do.
    expect(await runAll(t, false)).toMatchObject({ pages: 2, scanned: 130, eligible: 0, copied: 0 });
    const details = await t.run((ctx) => ctx.db.query('jobApplicationDetails').collect());
    expect(details).toHaveLength(130);
    expect(new Set(details.map((row) => row.jobApplicationId)).size).toBe(130);
  });
});

describe('deletion and export', () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
    vi.useFakeTimers();
  });
  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
    vi.useRealTimers();
  });

  it('deletes the details row with its application, and only that one', async () => {
    const { t, asMe } = await setup();
    const gone = await asMe.mutation(api.jobApplications.create, {
      company: 'Acme',
      role: 'PM',
      status: 'saved',
      notes: 'Delete me',
    });
    const kept = await asMe.mutation(api.jobApplications.create, {
      company: 'Beta',
      role: 'PM',
      status: 'saved',
      notes: 'Keep me',
    });

    await asMe.mutation(api.jobApplications.remove, { id: gone });

    expect(await detailsOf(t, gone)).toEqual([]);
    expect(await detailsOf(t, kept)).toHaveLength(1);
  });

  it('erases the details rows with the account and leaves other accounts alone', async () => {
    const { t, other, asMe } = await setup();
    await asMe.mutation(api.jobApplications.create, { company: 'Acme', role: 'PM', status: 'saved', notes: 'Mine' });
    const theirs = await insertLegacy(t, other);
    await t.run((ctx) =>
      ctx.db.insert('jobApplicationDetails', {
        userId: other,
        jobApplicationId: theirs,
        notes: 'Theirs',
        updatedAt: 1,
      }),
    );

    await asMe.mutation(api.accountData.deleteMyAccount, { bridgeSecret: BRIDGE_SECRET, confirmation: EMAIL });
    await t.finishAllScheduledFunctions(vi.runAllTimers);

    const left = await t.run((ctx) => ctx.db.query('jobApplicationDetails').collect());
    expect(left).toEqual([expect.objectContaining({ userId: other, notes: 'Theirs' })]);
  });

  it('exports the caller’s details rows', async () => {
    const { t, other, asMe } = await setup();
    const id = await asMe.mutation(api.jobApplications.create, {
      company: 'Acme',
      role: 'PM',
      status: 'saved',
      jobDescription: 'Exported posting',
    });
    const theirs = await insertLegacy(t, other);
    await t.run((ctx) =>
      ctx.db.insert('jobApplicationDetails', {
        userId: other,
        jobApplicationId: theirs,
        notes: 'Theirs',
        updatedAt: 1,
      }),
    );

    const tables: Record<string, Record<string, unknown>[]> = {};
    let position = undefined as Parameters<typeof asMe.query<typeof api.accountData.exportPage>>[1]['position'];
    for (let calls = 0; calls < 500; calls += 1) {
      const page = await asMe.query(api.accountData.exportPage, position ? { position } : {});
      if (page.table) (tables[page.table] ??= []).push(...page.rows);
      if (!page.next) break;
      position = page.next;
    }

    expect(tables.jobApplicationDetails).toEqual([
      expect.objectContaining({ jobApplicationId: id, jobDescription: 'Exported posting' }),
    ]);
    expect(JSON.stringify(tables)).not.toContain('Theirs');
  });
});

describe('old clients that read the text from getMyJobs (the iOS app)', () => {
  it('still get the text of rows whose legacy copy was cleared', async () => {
    const { t, me, asMe } = await setup();
    const before = await insertLegacy(t, me, { company: 'Before', notes: 'Legacy notes' });
    await stopWritingLegacy(t, true);
    const after = await asMe.mutation(api.jobApplications.create, {
      company: 'After',
      role: 'PM',
      status: 'saved',
      jobDescription: 'Posting',
      notes: 'Details only',
    });
    expect(await rowOf(t, after)).toMatchObject({ legacyTextCleared: true });

    const jobs = await asMe.query(api.jobApplications.getMyJobs, {});
    expect(jobs.find((job) => job._id === after)).toMatchObject({ jobDescription: 'Posting', notes: 'Details only' });
    expect(jobs.find((job) => job._id === before)).toMatchObject({ notes: 'Legacy notes' });
  });

  it('do not lose the hidden text when they save what the list showed', async () => {
    const { t, asMe } = await setup();
    await stopWritingLegacy(t, true);
    const id = await asMe.mutation(api.jobApplications.create, {
      company: 'Acme',
      role: 'PM',
      status: 'saved',
      jobDescription: 'Posting',
      notes: 'Keep me',
    });

    // An iOS edit: the editor is filled from getMyJobs and saves its notes back.
    const listed = (await asMe.query(api.jobApplications.getMyJobs, {})).find((job) => job._id === id);
    await asMe.mutation(api.jobApplications.update, { id, notes: listed?.notes, location: 'Madrid' });

    expect(await asMe.query(api.jobApplications.getById, { id })).toMatchObject({
      jobDescription: 'Posting',
      notes: 'Keep me',
      location: 'Madrid',
    });
  });

  it('a row written back with the setting off loses the cleared marker', async () => {
    const { t, asMe } = await setup();
    await stopWritingLegacy(t, true);
    const id = await asMe.mutation(api.jobApplications.create, {
      company: 'A',
      role: 'PM',
      status: 'saved',
      notes: 'x',
    });
    await t.run(async (ctx) => {
      const row = await ctx.db
        .query('settings')
        .withIndex('by_key', (q) => q.eq('key', STOP_WRITING_LEGACY_DETAIL_FIELDS))
        .unique();
      await ctx.db.patch(row!._id, { value: false });
    });
    await asMe.mutation(api.jobApplications.update, { id, notes: 'y' });

    const row = await rowOf(t, id);
    expect(row?.legacyTextCleared).toBeUndefined();
    expect(row?.notes).toBe('y');
  });
});

describe('getMyRecentSummaries', () => {
  it('lists the recent applications without any text', async () => {
    const { asMe } = await setup();
    const id = await asMe.mutation(api.jobApplications.create, {
      company: 'Acme',
      role: 'PM',
      status: 'applied',
      jobDescription: 'Posting',
      notes: 'Notes',
    });

    const [summary] = await asMe.query(api.jobApplications.getMyRecentSummaries, {});
    expect(summary).toEqual({ _id: id, company: 'Acme', role: 'PM', status: 'applied', updatedAt: expect.any(Number) });
  });
});

describe('a details row of another account', () => {
  it('is never patched by the write path; the application gets its own row', async () => {
    const { t, me, other, asMe } = await setup();
    const id = await insertLegacy(t, me, { notes: 'Mine' });
    const foreign = await t.run((ctx) =>
      ctx.db.insert('jobApplicationDetails', { userId: other, jobApplicationId: id, notes: 'Theirs', updatedAt: 1 }),
    );

    await asMe.mutation(api.jobApplications.update, { id, notes: 'Mine, edited' });

    expect((await t.run((ctx) => ctx.db.get(foreign)))?.notes).toBe('Theirs');
    const rows = await detailsOf(t, id);
    expect(rows.find((row) => row.userId === me)?.notes).toBe('Mine, edited');
    expect((await asMe.query(api.jobApplications.getById, { id }))?.notes).toBe('Mine, edited');
  });
});

describe('with the setting on', () => {
  it('deleting an application deletes its details row', async () => {
    const { t, asMe } = await setup();
    await stopWritingLegacy(t, true);
    const id = await asMe.mutation(api.jobApplications.create, {
      company: 'Acme',
      role: 'PM',
      status: 'saved',
      notes: 'Only in details',
    });
    expect(await detailsOf(t, id)).toHaveLength(1);

    await asMe.mutation(api.jobApplications.remove, { id });

    expect(await detailsOf(t, id)).toEqual([]);
    expect(await rowOf(t, id)).toBeNull();
  });

  it('the backfill copies old rows, skips moved ones and clears nothing', async () => {
    const { t, me, asMe } = await setup();
    const legacy = await insertLegacy(t, me, { jobDescription: 'Old posting' });
    await stopWritingLegacy(t, true);
    const moved = await asMe.mutation(api.jobApplications.create, {
      company: 'New',
      role: 'PM',
      status: 'saved',
      notes: 'Details only',
    });

    const page = await t.mutation(internal.dataMaintenance.backfillJobApplicationDetails, { dryRun: false });

    expect(page).toMatchObject({ isDone: true, scanned: 2, eligible: 1, copied: 1, flagged: 1 });
    expect(await detailsOf(t, legacy)).toEqual([expect.objectContaining({ jobDescription: 'Old posting' })]);
    expect((await rowOf(t, legacy))?.jobDescription).toBe('Old posting');
    expect(await detailsOf(t, moved)).toEqual([expect.objectContaining({ notes: 'Details only' })]);
    expect(await t.mutation(internal.dataMaintenance.backfillJobApplicationDetails, {})).toMatchObject({
      eligible: 0,
    });
  });
});

describe('getMyJobSummaries (web selectors)', () => {
  it('lists every application newest first, past the recent 50, without any text', async () => {
    const { t, me, asMe } = await setup();
    await t.run(async (ctx) => {
      for (let i = 0; i < 60; i++) {
        await ctx.db.insert('jobApplications', {
          userId: me,
          company: `Co ${i}`,
          role: 'PM',
          status: 'saved',
          jobDescription: 'Posting',
          notes: 'Notes',
          createdAt: i,
          updatedAt: i,
        });
      }
    });

    const summaries = await asMe.query(api.jobApplications.getMyJobSummaries, {});

    expect(summaries).toHaveLength(60);
    expect(summaries[0]).toEqual({
      _id: expect.any(String),
      company: 'Co 59',
      role: 'PM',
      status: 'saved',
      updatedAt: 59,
    });
    expect(JSON.stringify(summaries)).not.toMatch(/Posting|Notes/);
  });
});

describe('a legacy row edited with the setting on (the common case)', () => {
  it('moves both texts to details, and getMyJobs still returns them', async () => {
    const { t, me, asMe } = await setup();
    const id = await insertLegacy(t, me, { jobDescription: 'Legacy posting', notes: 'Old notes' });
    await stopWritingLegacy(t, true);

    await asMe.mutation(api.jobApplications.update, { id, notes: 'new' });

    const row = await rowOf(t, id);
    expect(row?.legacyTextCleared).toBe(true);
    expect(row).not.toHaveProperty('jobDescription');
    expect(row).not.toHaveProperty('notes');
    expect(await detailsOf(t, id)).toEqual([
      expect.objectContaining({ userId: me, jobDescription: 'Legacy posting', notes: 'new' }),
    ]);
    const listed = (await asMe.query(api.jobApplications.getMyJobs, {})).find((job) => job._id === id);
    expect(listed).toMatchObject({ jobDescription: 'Legacy posting', notes: 'new' });
  });
});

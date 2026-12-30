// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import { buildWorkspace } from '../../../convex/lib/applicationWorkspace';
import { makeConvexTest } from '../_convex-test-setup';

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;

describe('buildWorkspace', () => {
  it('starts with CV Roast and walks the steps in order', () => {
    const empty = buildWorkspace({ jobId: 'j1', status: 'saved', now: NOW });
    expect(empty.steps.map((s) => [s.id, s.state])).toEqual([
      ['cvRoast', 'next'],
      ['cvFixes', 'todo'],
      ['tailoredCv', 'todo'],
      ['coverLetter', 'todo'],
      ['salary', 'todo'],
      ['mockInterview', 'todo'],
      ['followUp', 'todo'],
    ]);
    expect(empty.steps[0].href).toBe('/cv-roast?jobId=j1');
    expect(empty.steps[3].href).toBe('/cover-letter?jobId=j1');
    expect(empty.steps[5].href).toBe('/mock-interview?jobId=j1');
    expect(empty.steps[6].followUp).toBe('markApplied');
  });

  it('counts Mi CV fixes when the base CV changed after the roast or came from it', () => {
    const after = buildWorkspace({
      jobId: 'j1',
      status: 'saved',
      now: NOW,
      roastId: 'r1',
      roastAt: 10,
      baseDocId: 'd1',
      baseDocUpdatedAt: 20,
    });
    expect(after.steps[1]).toMatchObject({ state: 'done', resultHref: '/resume-builder/d1' });
    expect(after.nextStep).toBe('tailoredCv');
    const before = buildWorkspace({
      jobId: 'j1',
      status: 'saved',
      now: NOW,
      roastId: 'r1',
      roastAt: 30,
      baseDocId: 'd1',
      baseDocUpdatedAt: 20,
    });
    expect(before.steps[1]).toMatchObject({ state: 'next', href: '/resume-builder/d1' });
    const noDoc = buildWorkspace({ jobId: 'j1', status: 'saved', now: NOW, roastId: 'r1', roastAt: 30 });
    expect(noDoc.steps[1].href).toBe('/cv-roast/r1');
  });

  it('waits a week after applying before asking for the follow-up, then marks it done', () => {
    const all = {
      roastId: 'r',
      roastAt: 1,
      roastDocId: 'd',
      tailoredDocId: 't',
      coverLetterId: 'c',
      salaryId: 's',
      mockInterviewId: 'm',
    };
    const waiting = buildWorkspace({ jobId: 'j1', status: 'applied', appliedAt: NOW - DAY, now: NOW, ...all });
    expect(waiting.steps[6]).toMatchObject({ followUp: 'wait', state: 'todo', dueAt: NOW + 6 * DAY });
    expect(waiting.nextStep).toBeNull();
    const due = buildWorkspace({ jobId: 'j1', status: 'applied', appliedAt: NOW - 8 * DAY, now: NOW, ...all });
    expect(due.steps[6]).toMatchObject({ followUp: 'due', state: 'next' });
    expect(buildWorkspace({ jobId: 'j1', status: 'applied', followedUpAt: NOW, now: NOW, ...all }).done).toBe(7);
    expect(buildWorkspace({ jobId: 'j1', status: 'interviewing', now: NOW, ...all }).steps[6].state).toBe('done');
  });

  it('asks for the follow-up again once one is due after the last follow-up, as the pending list', () => {
    const all = { roastId: 'r', roastAt: 1, roastDocId: 'd', tailoredDocId: 't', coverLetterId: 'c' };
    const base = { jobId: 'j1', status: 'applied', appliedAt: NOW - 30 * DAY, now: NOW, ...all };
    const stale = buildWorkspace({ ...base, followedUpAt: NOW - 10 * DAY });
    expect(stale.steps[6]).toMatchObject({ followUp: 'due', dueAt: NOW - 3 * DAY });
    expect(buildWorkspace({ ...base, followedUpAt: NOW - 2 * DAY }).steps[6]).toMatchObject({ followUp: 'done' });
  });

  it('holds the follow-up back while a next action is planned, without a date to wait for', () => {
    const held = buildWorkspace({
      jobId: 'j1',
      status: 'applied',
      appliedAt: NOW - 10 * DAY,
      nextActionDueAt: NOW + 2 * DAY,
      now: NOW,
    });
    expect(held.steps[6]).toMatchObject({ followUp: 'wait', state: 'todo' });
    expect(held.steps[6].dueAt).toBeUndefined();
  });

  it('counts a later interview as contact, so nothing is due before it', () => {
    const step = buildWorkspace({
      jobId: 'j1',
      status: 'applied',
      appliedAt: NOW - 10 * DAY,
      interviewDates: [NOW + 5 * DAY],
      now: NOW,
    }).steps[6];
    expect(step).toMatchObject({ followUp: 'wait', dueAt: NOW + 12 * DAY });
  });
});

describe('applicationWorkspace.get', () => {
  it('returns the owner’s workspace with results attached, and null for others or bad ids', async () => {
    const t = makeConvexTest();
    const [me, other] = await t.run(async (ctx) => [
      await ctx.db.insert('users', { email: 'me@test.com' }),
      await ctx.db.insert('users', { email: 'o@test.com' }),
    ]);
    const jobId = await t.run((ctx) =>
      ctx.db.insert('jobApplications', {
        userId: me,
        company: 'Glovo',
        role: 'FE',
        status: 'saved',
        createdAt: 1,
        updatedAt: 1,
      }),
    );
    await t.run((ctx) =>
      ctx.db.insert('coverLetters', {
        userId: me,
        company: 'Glovo',
        role: 'FE',
        tone: 'professional',
        locale: 'es',
        letter: 'x',
        keyMatches: [],
        suggestions: [],
        jobApplicationId: jobId,
        createdAt: 2,
      }),
    );
    const asMe = t.withIdentity({ subject: me as string });
    const workspace = await asMe.query(api.applicationWorkspace.get, { id: jobId });
    expect(workspace?.job).toMatchObject({ company: 'Glovo', status: 'saved' });
    expect(workspace?.steps.find((s) => s.id === 'coverLetter')?.state).toBe('done');
    expect(
      await t.withIdentity({ subject: other as string }).query(api.applicationWorkspace.get, { id: jobId }),
    ).toBeNull();
    expect(await asMe.query(api.applicationWorkspace.get, { id: 'not-an-id' })).toBeNull();
    expect(await t.query(api.applicationWorkspace.get, { id: jobId })).toBeNull();

    await expect(
      t.withIdentity({ subject: other as string }).mutation(api.applicationWorkspace.markFollowedUp, { id: jobId }),
    ).rejects.toThrow(/Not found/);
    await asMe.mutation(api.applicationWorkspace.markFollowedUp, { id: jobId });
    expect((await t.run((ctx) => ctx.db.get(jobId)))?.followedUpAt).toBeTypeOf('number');
  });

  it('counts every contact like the pending list: a later status change delays the follow-up', async () => {
    const t = makeConvexTest();
    const me = await t.run((ctx) => ctx.db.insert('users', { email: 'me@test.com' }));
    const now = Date.now();
    const sentAt = now - 10 * DAY;
    const backToApplied = now - 2 * DAY;
    const jobId = await t.run((ctx) =>
      ctx.db.insert('jobApplications', {
        userId: me,
        company: 'Glovo',
        role: 'FE',
        status: 'applied',
        appliedAt: sentAt,
        statusHistory: [
          { status: 'applied', at: sentAt },
          { status: 'saved', at: now - 5 * DAY },
          { status: 'applied', at: backToApplied },
        ],
        createdAt: sentAt,
        updatedAt: backToApplied,
      }),
    );
    const workspace = await t
      .withIdentity({ subject: me as string })
      .query(api.applicationWorkspace.get, { id: jobId });
    expect(workspace?.steps.find((step) => step.id === 'followUp')).toMatchObject({
      followUp: 'wait',
      dueAt: backToApplied + 7 * DAY,
    });
  });
});

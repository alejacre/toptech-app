// @vitest-environment node
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import schema from '../../../convex/schema';
import { CASCADE, JOB_LINKED_TABLES, UNLINK_TABLES } from '../../../convex/lib/jobApplicationLinks';
import { offerOutcomeValidator } from '../../../convex/lib/jobApplicationStatus';
import { persistSyncResult } from '../../../convex/lib/aiJobPersistence';
import { countKey, type JobLinkedTable } from '../../../convex/lib/tables';
import { makeConvexTest, runFeatureRowEffects } from '../_convex-test-setup';
import { completePersistedJob } from './_persisted-job';

const DAY = 24 * 60 * 60 * 1000;
afterEach(() => vi.useRealTimers());

type T = ReturnType<typeof makeConvexTest>;

async function grantPro(t: T, userId: Id<'users'>) {
  const now = Date.now();
  await t.run((ctx) =>
    ctx.db.insert('billingSubscriptions', {
      userId,
      planCode: 'pro_3m_150',
      status: 'active',
      expiresAt: now + 80 * DAY,
      createdAt: now - 10 * DAY,
      updatedAt: now,
    }),
  );
}

async function setup() {
  const t = makeConvexTest();
  const [me, other] = await t.run(async (ctx) => [
    await ctx.db.insert('users', { email: 'me@test.com' }),
    await ctx.db.insert('users', { email: 'other@test.com' }),
  ]);
  return { t, me, other, asMe: t.withIdentity({ subject: me as string }) };
}

const roastAnalysis = {
  atsScore: { score: 80, keywordsFound: [], keywordsMissing: [], formatIssues: [] },
  overallScore: 70,
  percentile: 'top 20%',
  sixSecondVerdict: 'ok',
  sections: [],
  hardTruths: [],
  quickWins: [],
  recruiterPerspective: 'ok',
};

const fitResult = {
  overallScore: 80,
  recommendation: 'apply',
  recommendationReasoning: 'Strong match',
  dimensions: [{ key: 'skills', score: 80, reasoning: 'Covers the stack' }],
  gaps: [],
  strengths: [],
};

function voiceSession(userId: Id<'users'>, jobApplicationId?: Id<'jobApplications'>) {
  return {
    userId,
    status: 'ended' as const,
    company: 'amazon',
    role: 'PM',
    interviewType: 'mixed' as const,
    durationMinutes: 15,
    language: 'es' as const,
    metered: true,
    reservedSeconds: 900,
    createdAt: Date.now(),
    jobApplicationId,
  };
}

/** Links one row of each kind to `jobId` for `userId`. */
async function linkEverything(t: T, userId: Id<'users'>, jobId: Id<'jobApplications'>) {
  const ids = await t.run(async (ctx) => {
    const postingId = await ctx.db.insert('jobPostings', {
      provider: 'lever',
      board: 'acme',
      externalId: 'x',
      company: 'Acme',
      title: 'PM',
      applyUrl: 'https://jobs.lever.co/acme/x',
      open: true,
      firstSeenAt: Date.now(),
      lastSeenAt: Date.now(),
    });
    return {
      roast: await ctx.db.insert('cvRoasts', {
        userId,
        cvContent: 'cv',
        brutalityLevel: 'honest',
        analysis: roastAnalysis,
        jobApplicationId: jobId,
        createdAt: 1,
      }),
      letter: await ctx.db.insert('coverLetters', {
        userId,
        company: 'Acme',
        role: 'PM',
        tone: 'professional',
        locale: 'es',
        letter: 'Hola',
        keyMatches: [],
        suggestions: [],
        jobApplicationId: jobId,
        createdAt: 2,
      }),
      voice: await ctx.db.insert('voiceInterviewSessions', voiceSession(userId, jobId)),
      pick: await ctx.db.insert('dailyOfferPicks', {
        userId,
        postingId,
        day: '2026-11-25',
        company: 'Acme',
        title: 'PM',
        applyUrl: 'https://jobs.lever.co/acme/x',
        score: 80,
        matchedRole: 'PM',
        matchedKeywords: [],
        status: 'approved',
        jobApplicationId: jobId,
        decidedAt: Date.now(),
        createdAt: Date.now(),
      }),
    };
  });
  const { resultId } = await completePersistedJob(t, userId, { feature: 'jobFit', jobApplicationId: jobId }, fitResult);
  return { ...ids, fit: resultId as Id<'jobFitResults'> };
}

// Saves count their result after they commit (featureRowEffects.apply): run that first.
async function fitCount(t: T, userId: Id<'users'>) {
  await runFeatureRowEffects(t);
  return t.run(
    async (ctx) =>
      (
        await ctx.db
          .query('tableCounts')
          .withIndex('by_tableName', (q) => q.eq('tableName', countKey('jobFitResults', userId)))
          .first()
      )?.count ?? 0,
  );
}

describe('deleting a job application', () => {
  it('unlinks the results that stand alone, keeps its Job Fit results counted and leaves other users alone', async () => {
    const { t, me, other, asMe } = await setup();
    const jobId = await asMe.mutation(api.jobApplications.create, { company: 'Acme', role: 'PM', status: 'applied' });
    const mine = await linkEverything(t, me, jobId);
    // A row of someone else that carries the same id (the repair reports these, the cascade never touches them).
    const theirs = await t.run((ctx) => ctx.db.insert('voiceInterviewSessions', voiceSession(other, jobId)));
    expect(await fitCount(t, me)).toBe(1);

    await asMe.mutation(api.jobApplications.remove, { id: jobId });

    const after = await t.run(async (ctx) => ({
      job: await ctx.db.get(jobId),
      roast: await ctx.db.get(mine.roast),
      letter: await ctx.db.get(mine.letter),
      voice: await ctx.db.get(mine.voice),
      pick: await ctx.db.get(mine.pick),
      fit: await ctx.db.get(mine.fit),
      theirs: await ctx.db.get(theirs),
    }));
    expect(after.job).toBeNull();
    for (const row of [after.roast, after.letter, after.voice, after.pick]) {
      expect(row).not.toBeNull();
      expect(row?.jobApplicationId).toBeUndefined();
    }
    // Job Fit quota counts these rows: they stay, linked, until a schema change lets the link go.
    expect(after.fit?.jobApplicationId).toBe(jobId);
    expect(await fitCount(t, me)).toBe(1);
    expect(after.theirs?.jobApplicationId).toBe(jobId);
  });

  it('lets a run that was linked to it be linked to another application', async () => {
    const { t, me, asMe } = await setup();
    const first = await asMe.mutation(api.jobApplications.create, { company: 'Acme', role: 'PM', status: 'saved' });
    const second = await asMe.mutation(api.jobApplications.create, { company: 'Beta', role: 'PM', status: 'saved' });
    const { roast } = await linkEverything(t, me, first);
    await asMe.mutation(api.jobApplications.remove, { id: first });

    await asMe.mutation(api.jobSearch.linkToolRun, { feature: 'cvRoast', resultId: roast, jobApplicationId: second });
    expect((await t.run((ctx) => ctx.db.get(roast)))?.jobApplicationId).toBe(second);
  });

  it('continues past one batch of a table it can only scan by user', async () => {
    const { t, me, asMe } = await setup();
    const jobId = await asMe.mutation(api.jobApplications.create, { company: 'Acme', role: 'PM', status: 'saved' });
    // voiceInterviewSessions read 50 rows per transaction (lib/tables.ts): the linked one is past the first batch.
    await t.run(async (ctx) => {
      for (let i = 0; i < 60; i++) await ctx.db.insert('voiceInterviewSessions', voiceSession(me));
    });
    const linked = await t.run((ctx) => ctx.db.insert('voiceInterviewSessions', voiceSession(me, jobId)));
    vi.useFakeTimers();
    await asMe.mutation(api.jobApplications.remove, { id: jobId });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    expect((await t.run((ctx) => ctx.db.get(linked)))?.jobApplicationId).toBeUndefined();
  });

  it('a Job Fit job finishing after the delete saves and counts its result as before', async () => {
    const { t, me, asMe } = await setup();
    const jobId = await asMe.mutation(api.jobApplications.create, { company: 'Acme', role: 'PM', status: 'saved' });
    await asMe.mutation(api.jobApplications.remove, { id: jobId });

    const { jobId: aiJobId, resultId } = await completePersistedJob(
      t,
      me,
      { feature: 'jobFit', jobApplicationId: jobId },
      fitResult,
    );
    expect((await t.run((ctx) => ctx.db.get(resultId as Id<'jobFitResults'>)))?.jobApplicationId).toBe(jobId);
    expect(await fitCount(t, me)).toBe(1);
    expect((await t.run((ctx) => ctx.db.get(aiJobId)))?.status).toBe('completed');
  });

  it('a synchronous MCP save whose application was deleted keeps its result without the link', async () => {
    const { t, me, asMe } = await setup();
    await grantPro(t, me);
    const jobId = await asMe.mutation(api.jobApplications.create, { company: 'Acme', role: 'PM', status: 'saved' });
    await asMe.mutation(api.jobApplications.remove, { id: jobId });

    const saved = await asMe.mutation(internal.aiJobSync.persistResult, {
      persistContext: {
        feature: 'coverLetter',
        company: 'Acme',
        role: 'PM',
        tone: 'professional',
        locale: 'es',
        jobApplicationId: jobId,
      },
      result: { letter: 'Hola', keyMatches: [], suggestions: [] },
      modelUsed: 'gpt-5-mini',
    });
    const letter = await t.run((ctx) => ctx.db.get(saved.resultId as Id<'coverLetters'>));
    expect(letter).not.toBeNull();
    expect(letter?.jobApplicationId).toBeUndefined();
  });

  it("a synchronous MCP save still refuses someone else's application", async () => {
    const { t, me, other, asMe } = await setup();
    await grantPro(t, me);
    const theirs = await t
      .withIdentity({ subject: other as string })
      .mutation(api.jobApplications.create, { company: 'Acme', role: 'PM', status: 'saved' });
    await expect(
      asMe.mutation(internal.aiJobSync.persistResult, {
        persistContext: {
          feature: 'coverLetter',
          company: 'Acme',
          role: 'PM',
          tone: 'professional',
          locale: 'es',
          jobApplicationId: theirs,
        },
        result: { letter: 'Hola', keyMatches: [], suggestions: [] },
        modelUsed: 'gpt-5-mini',
      }),
    ).rejects.toThrow(/Job application not found/);
    expect(await t.run((ctx) => ctx.db.query('coverLetters').collect())).toEqual([]);
  });

  it('a synchronous MCP save refuses an id of another table, even a deleted one', async () => {
    const { t, me, asMe } = await setup();
    await grantPro(t, me);
    const notAnApplication = await t.run(async (ctx) => {
      const id = await ctx.db.insert('voiceInterviewSessions', voiceSession(me));
      await ctx.db.delete(id);
      return id as unknown as Id<'jobApplications'>;
    });
    // Called inside a transaction: the function's args validator would refuse the id before the check runs.
    await expect(
      asMe.run((ctx) =>
        persistSyncResult(ctx as never, {
          persistContext: {
            feature: 'coverLetter',
            company: 'Acme',
            role: 'PM',
            tone: 'professional',
            locale: 'es',
            jobApplicationId: notAnApplication,
          },
          result: { letter: 'Hola', keyMatches: [], suggestions: [] },
          modelUsed: 'gpt-5-mini',
        }),
      ),
    ).rejects.toThrow(/Job application not found/);
    expect(await t.run((ctx) => ctx.db.query('coverLetters').collect())).toEqual([]);
  });

  it('a tool job finishing after the delete saves its result without the link', async () => {
    const { t, me, asMe } = await setup();
    const jobId = await asMe.mutation(api.jobApplications.create, { company: 'Acme', role: 'PM', status: 'saved' });
    await asMe.mutation(api.jobApplications.remove, { id: jobId });

    const { resultId } = await completePersistedJob(
      t,
      me,
      {
        feature: 'coverLetter',
        company: 'Acme',
        role: 'PM',
        tone: 'professional',
        locale: 'es',
        jobApplicationId: jobId,
      },
      { letter: 'Hola', keyMatches: [], suggestions: [] },
    );
    const letter = await t.run((ctx) => ctx.db.get(resultId as Id<'coverLetters'>));
    expect(letter).not.toBeNull();
    expect(letter?.jobApplicationId).toBeUndefined();
  });

  it('has a cascade entry for every table that may link to an application', () => {
    expectTypeOf<keyof typeof CASCADE>().toEqualTypeOf<JobLinkedTable>();
    expect(Object.keys(CASCADE).sort()).toEqual([...JOB_LINKED_TABLES].sort());
    expect(UNLINK_TABLES).not.toContain('jobFitResults');
    expect(CASCADE.jobFitResults.onDelete).toBe('keep');
  });

  it('lets the dangling-link repair clear every table the cascade unlinks', async () => {
    const { t, me } = await setup();
    const gone = await t.run(async (ctx) => {
      const id = await ctx.db.insert('jobApplications', {
        userId: me,
        company: 'Acme',
        role: 'PM',
        status: 'saved',
        createdAt: 1,
        updatedAt: 1,
      });
      await ctx.db.delete(id);
      return id;
    });
    const voice = await t.run((ctx) => ctx.db.insert('voiceInterviewSessions', voiceSession(me, gone)));
    const page = await t.mutation(internal.dataMaintenance.repairDanglingJobApplicationReferences, {
      tableName: 'voiceInterviewSessions',
      dryRun: false,
    });
    expect(page).toMatchObject({ dangling: 1, cleared: 1 });
    expect((await t.run((ctx) => ctx.db.get(voice)))?.jobApplicationId).toBeUndefined();
  });
});

describe('the job application write path', () => {
  const events = (t: T) =>
    t.run(async (ctx) =>
      (await ctx.db.query('featureEvents').collect()).map((e) => ({ event: e.event, metadata: e.metadata })),
    );
  const badgesOf = (t: T, userId: Id<'users'>) =>
    t.run(async (ctx) =>
      (
        await ctx.db
          .query('userAchievements')
          .withIndex('by_user', (q) => q.eq('userId', userId))
          .collect()
      ).map((b) => b.badgeId),
    );

  /**
   * An application stored directly, plus an offer row the write path never
   * saw: the first_offer badge appears only when a write runs checkAndAward.
   */
  async function seeded(fields: Partial<Doc<'jobApplications'>> = {}) {
    const ctx0 = await setup();
    const { t, me } = ctx0;
    const now = Date.now();
    const [id] = await t.run(async (ctx) => [
      await ctx.db.insert('jobApplications', {
        userId: me,
        company: 'Acme',
        role: 'PM',
        status: 'applied',
        appliedAt: now - 3 * DAY,
        statusHistory: [{ status: 'applied', at: now - 3 * DAY }],
        createdAt: now - 3 * DAY,
        updatedAt: now - 3 * DAY,
        ...fields,
      }),
      await ctx.db.insert('jobApplications', {
        userId: me,
        company: 'Offer Co',
        role: 'PM',
        status: 'offer',
        createdAt: 1,
        updatedAt: 1,
      }),
    ]);
    return { ...ctx0, id, now };
  }
  const stored = (t: T, id: Id<'jobApplications'>) => t.run((ctx) => ctx.db.get(id));

  it.each([
    {
      name: 'a status change records its event and checks badges',
      run: (s: Awaited<ReturnType<typeof seeded>>) =>
        s.asMe.mutation(api.jobApplications.updateStatus, { id: s.id, status: 'rejected' }),
      row: { status: 'rejected' },
      events: [{ event: 'application_status_changed', metadata: JSON.stringify({ from: 'applied', to: 'rejected' }) }],
      badges: true,
    },
    {
      name: 'a no-op status records nothing and checks no badge',
      run: (s: Awaited<ReturnType<typeof seeded>>) =>
        s.asMe.mutation(api.jobApplications.updateStatus, { id: s.id, status: 'applied' }),
      row: { status: 'applied' },
      events: [],
      badges: false,
    },
    {
      name: 'an edit that changes nothing badges read checks no badge',
      run: (s: Awaited<ReturnType<typeof seeded>>) =>
        s.asMe.mutation(api.jobApplications.update, { id: s.id, notes: 'Call Marta' }),
      row: { notes: 'Call Marta', status: 'applied' },
      events: [],
      badges: false,
    },
    {
      name: 'interview dates move it to interviewing',
      run: (s: Awaited<ReturnType<typeof seeded>>) =>
        s.asMe.mutation(api.jobApplications.setInterviewDates, { id: s.id, dates: [s.now + 2 * DAY] }),
      row: { status: 'interviewing' },
      events: [
        {
          event: 'application_status_changed',
          metadata: JSON.stringify({ from: 'applied', to: 'interviewing', source: 'interview_date' }),
        },
      ],
      badges: true,
    },
    {
      name: 'a bare interviewAt moves interviewDates with it, and the status',
      run: (s: Awaited<ReturnType<typeof seeded>>) =>
        s.asMe.mutation(api.jobApplications.update, { id: s.id, interviewAt: s.now + 2 * DAY }),
      row: { status: 'interviewing' },
      events: [
        {
          event: 'application_status_changed',
          metadata: JSON.stringify({ from: 'applied', to: 'interviewing', source: 'interview_date' }),
        },
      ],
      badges: true,
    },
    {
      name: 'followedUpAt through update completes the follow-up',
      run: (s: Awaited<ReturnType<typeof seeded>>) =>
        s.asMe.mutation(api.jobApplications.update, { id: s.id, followedUpAt: s.now - DAY }),
      row: { status: 'applied' },
      events: [{ event: 'next_action_completed', metadata: JSON.stringify({ kind: 'followUp', source: 'edit' }) }],
      badges: false,
    },
    {
      name: 'markFollowedUp completes the follow-up from the workspace',
      run: (s: Awaited<ReturnType<typeof seeded>>) =>
        s.asMe.mutation(api.applicationWorkspace.markFollowedUp, { id: s.id }),
      row: { status: 'applied' },
      events: [{ event: 'next_action_completed', metadata: JSON.stringify({ kind: 'followUp', source: 'workspace' }) }],
      badges: false,
    },
  ])('$name', async ({ run, row, events: expected, badges }) => {
    const s = await seeded();
    await run(s);
    const job = await stored(s.t, s.id);
    expect(job).toMatchObject(row);
    expect(job!.updatedAt).toBeGreaterThan(s.now - DAY);
    expect(await events(s.t)).toEqual(expected);
    expect((await badgesOf(s.t, s.me)).includes('first_offer')).toBe(badges);
  });

  it('keeps interviewAt and interviewDates together: past dates stay, the next one is replaced', async () => {
    const s = await seeded({ status: 'interviewing', interviewDates: [Date.now() - 5 * DAY, Date.now() + DAY] });
    const next = s.now + 4 * DAY;
    await s.asMe.mutation(api.jobApplications.update, { id: s.id, interviewAt: next });
    const job = await stored(s.t, s.id);
    expect(job?.interviewDates).toEqual([s.now - 5 * DAY, next].map((d) => expect.closeTo(d, -3)));
    expect(job?.interviewAt).toBe(job?.interviewDates?.[1]);
  });

  it('keeps the single legacy interview date of an older row as a past interview', async () => {
    const past = Date.now() - 5 * DAY;
    const s = await seeded({ status: 'interviewing', interviewAt: past });
    const next = s.now + 4 * DAY;
    await s.asMe.mutation(api.jobApplications.update, { id: s.id, interviewAt: next });
    expect((await stored(s.t, s.id))?.interviewDates).toEqual([past, next]);
  });

  it('a bare interviewAt replaces only the next interview: later and past ones stay', async () => {
    const at = Date.now();
    const [past, soon, later] = [at - 5 * DAY, at + 2 * DAY, at + 10 * DAY];
    const s = await seeded({ status: 'interviewing', interviewDates: [past, soon, later], interviewAt: soon });
    const moved = at + 5 * DAY;
    await s.asMe.mutation(api.jobApplications.update, { id: s.id, interviewAt: moved });
    const job = await stored(s.t, s.id);
    expect(job?.interviewDates).toEqual([past, moved, later]);
    expect(job?.interviewAt).toBe(moved);
  });

  it('a bare interviewAt with no upcoming interview adds one', async () => {
    const past = Date.now() - 5 * DAY;
    const s = await seeded({ status: 'interviewing', interviewDates: [past], interviewAt: past });
    const next = Date.now() + 3 * DAY;
    await s.asMe.mutation(api.jobApplications.update, { id: s.id, interviewAt: next });
    expect((await stored(s.t, s.id))?.interviewDates).toEqual([past, next]);
  });

  it('a bare interviewAt in the past is added and never replaces the next interview', async () => {
    const at = Date.now();
    const [past, soon, later] = [at - 5 * DAY, at + 2 * DAY, at + 10 * DAY];
    const s = await seeded({ status: 'interviewing', interviewDates: [past, soon, later], interviewAt: soon });
    const recent = at - 3 * DAY;
    await s.asMe.mutation(api.jobApplications.update, { id: s.id, interviewAt: recent });
    const job = await stored(s.t, s.id);
    expect(job?.interviewDates).toEqual([past, recent, soon, later]);
    expect(job?.interviewAt).toBe(soon);

    await s.asMe.mutation(api.jobApplications.update, { id: s.id, interviewAt: recent });
    expect((await stored(s.t, s.id))?.interviewDates).toEqual([past, recent, soon, later]);
  });

  it('the home card asks for no follow-up while a next action is planned', async () => {
    const sentAt = Date.now() - 10 * DAY;
    const s = await seeded({
      appliedAt: sentAt,
      statusHistory: [{ status: 'applied', at: sentAt }],
      nextAction: 'Call Marta',
      nextActionDueAt: Date.now() + 3 * DAY,
    });
    const home = await s.asMe.query(api.jobSearch.getHome, {});
    expect(home?.applications.find((app) => app.id === s.id)?.followUpDue).toBe(false);
    expect(home?.followUps).toEqual([]);
  });

  it('linking a run touches the application, checks badges and records the link', async () => {
    const s = await seeded();
    const roast = await s.t.run((ctx) =>
      ctx.db.insert('cvRoasts', {
        userId: s.me,
        cvContent: 'cv',
        brutalityLevel: 'honest',
        analysis: roastAnalysis,
        createdAt: 1,
      }),
    );
    await s.asMe.mutation(api.jobSearch.linkToolRun, { feature: 'cvRoast', resultId: roast, jobApplicationId: s.id });
    expect((await stored(s.t, s.id))!.updatedAt).toBeGreaterThan(s.now - DAY);
    expect(await events(s.t)).toEqual([
      { event: 'tool_run_linked_to_application', metadata: JSON.stringify({ feature: 'cvRoast', source: 'prompt' }) },
    ]);
    expect(await badgesOf(s.t, s.me)).toContain('first_offer');
  });

  it('a delete records no event and checks no badge', async () => {
    const s = await seeded();
    await s.asMe.mutation(api.jobApplications.remove, { id: s.id });
    expect(await stored(s.t, s.id)).toBeNull();
    expect(await events(s.t)).toEqual([]);
    expect(await badgesOf(s.t, s.me)).not.toContain('first_offer');
  });
});

describe('offerOutcomeValidator', () => {
  it('matches schema.ts jobApplications.offerOutcome', () => {
    const field = (schema.tables.jobApplications.validator as unknown as { json: { value: Record<string, unknown> } })
      .json.value.offerOutcome as { fieldType: unknown };
    expect(field.fieldType).toEqual((offerOutcomeValidator as unknown as { json: unknown }).json);
  });
});

describe('jobApplications.getPreparationStatus', () => {
  it("ticks the steps of the caller's linked rows and returns null for someone else's application", async () => {
    const { t, me, other, asMe } = await setup();
    const jobId = await asMe.mutation(api.jobApplications.create, { company: 'Acme', role: 'PM', status: 'saved' });
    await linkEverything(t, me, jobId);

    expect(await asMe.query(api.jobApplications.getPreparationStatus, { id: jobId })).toEqual({
      cvRoast: true,
      coverLetter: true,
      salary: false,
      mockInterview: false,
      resume: false,
      completedCount: 2,
    });
    expect(
      await t.withIdentity({ subject: other as string }).query(api.jobApplications.getPreparationStatus, { id: jobId }),
    ).toBeNull();
  });
});

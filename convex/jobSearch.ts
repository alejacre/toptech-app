import { mutation, query } from './_generated/server';
import type { MutationCtx, QueryCtx } from './_generated/server';
import { ConvexError, v, type VLiteral } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { internal } from './_generated/api';
import { getAuthUserId } from './auth';
import { requireAuthenticatedUser } from './lib/authHelpers';
import { loadPrepStepsByJob } from './lib/preparation';
import { channelFunnel } from './lib/jobApplicationFunnel';
import { APPLICATION_COUNT_LIMIT, displayStatus, isOpen, isPrepStage, wasSent } from './lib/jobApplicationStatus';
import { followUpDue } from './lib/jobApplicationPending';
import { pickNextAction, type NextActionJob } from './lib/nextAction';
import { requireOwned } from './lib/ownership';
import { writeJobApplication } from './lib/jobApplicationWrite';
import { PREP_TABLES, prepStepOf, type PrepTable } from './lib/tables';
import {
  DEFAULT_GOALS,
  MANUAL_GOALS,
  MAX_TARGET,
  WEEK_MS,
  goalProgress,
  isGoalType,
  planProfileFor,
  planStreak,
  sanitizeGoals,
  searchWeekNumber,
  weekStartOf,
  type PlanActivity,
  type WeeklyGoal,
} from './lib/weeklyPlan';
import { recordJobSearchEvent } from './jobSearchEvents';
import { reminderAddressStatus } from './lib/reminderRecipient';
import { canSendJobSearchEmail } from './lib/jobSearchEmailGate';

const JOB_LIMIT = 50;
const MAX_DISMISSED = 100;
const ACTION_KEY = /^[a-zA-Z]{1,40}(:[a-z0-9]{1,64})?$/;

type Ctx = QueryCtx | MutationCtx;

export async function getPreferences(ctx: Ctx, userId: Id<'users'>): Promise<Doc<'jobSearchPreferences'> | null> {
  return ctx.db
    .query('jobSearchPreferences')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .first();
}

/** Loads and creates the per-user row on first write. */
async function ensurePreferences(ctx: MutationCtx, userId: Id<'users'>): Promise<Doc<'jobSearchPreferences'>> {
  const existing = await getPreferences(ctx, userId);
  if (existing) return existing;
  const now = Date.now();
  const id = await ctx.db.insert('jobSearchPreferences', {
    userId,
    dismissedActions: [],
    createdAt: now,
    updatedAt: now,
  });
  return (await ctx.db.get(id))!;
}

/** The caller's recent applications with their prep checklist, in the shape the planners read. */
async function loadJobsWithPrep(ctx: Ctx, userId: Id<'users'>, latest?: Doc<'jobApplications'>[]) {
  const jobs =
    latest ??
    (await ctx.db
      .query('jobApplications')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .order('desc')
      .take(JOB_LIMIT));
  const prep = await loadPrepStepsByJob(ctx, userId, jobs);
  return jobs.map((job) => ({ doc: job, prep: prep.get(job._id)! }));
}

type JobsWithPrep = Awaited<ReturnType<typeof loadJobsWithPrep>>;

function toPlannerJob({ doc, prep }: JobsWithPrep[number]): NextActionJob {
  // A planned next action holds the follow-up (the follow-up rule reads its due date).
  const planned: Partial<Pick<Doc<'jobApplications'>, 'nextActionDueAt'>> = { nextActionDueAt: doc.nextActionDueAt };
  return {
    ...planned,
    id: doc._id,
    company: doc.company,
    role: doc.role,
    status: displayStatus(doc.status),
    appliedAt: doc.appliedAt,
    interviewAt: doc.interviewAt,
    interviewDates: doc.interviewDates,
    statusHistory: doc.statusHistory,
    lastInteractionAt: doc.lastInteractionAt,
    followedUpAt: doc.followedUpAt,
    updatedAt: doc.updatedAt,
    prep,
  };
}

/** `jobs`: the caller's latest applications with prep, when the caller already loaded them. */
async function computeNextAction(ctx: Ctx, userId: Id<'users'>, now = Date.now(), jobs?: JobsWithPrep) {
  const [profile, latestRoast, linkedin, resumeDoc, prefs, latestJobs] = await Promise.all([
    ctx.db
      .query('userProfiles')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first(),
    ctx.db
      .query('cvRoasts')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .first(),
    ctx.db
      .query('linkedinReviews')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first(),
    ctx.db
      .query('resumeDocuments')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first(),
    getPreferences(ctx, userId),
    jobs ?? loadJobsWithPrep(ctx, userId),
  ]);
  return pickNextAction({
    hasProfile: profile !== null,
    roastCount: latestRoast ? 1 : 0,
    latestRoastScore: latestRoast?.analysis.overallScore,
    linkedinCount: linkedin ? 1 : 0,
    hasSavedResume: resumeDoc !== null,
    jobs: latestJobs.map(toPlannerJob),
    dismissed: new Set((prefs?.dismissedActions ?? []).map((d) => d.key)),
    now,
  });
}

/** "Tu siguiente paso" for the signed-in user; null when signed out. */
export const getNextAction = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    return computeNextAction(ctx, userId);
  },
});

/** "Ya lo hice": hide this action; the next one in priority takes its place. */
export const dismissNextAction = mutation({
  args: { key: v.string() },
  returns: v.null(),
  handler: async (ctx, { key }) => {
    const userId = await requireAuthenticatedUser(ctx);
    if (!ACTION_KEY.test(key)) throw new ConvexError('Invalid action');
    const current = await computeNextAction(ctx, userId);
    // Only the action currently shown can be dismissed: a client cannot pre-hide others.
    if (current.key !== key) return null;
    const prefs = await ensurePreferences(ctx, userId);
    const dismissedActions = [...prefs.dismissedActions.filter((d) => d.key !== key), { key, at: Date.now() }].slice(
      -MAX_DISMISSED,
    );
    await ctx.db.patch(prefs._id, { dismissedActions, updatedAt: Date.now() });
    await recordJobSearchEvent(ctx, userId, 'next_action_completed', { kind: current.kind, source: 'dismiss' });
    return null;
  },
});

/** Tools whose runs can be attached to an application after the run: the prep step names. */
const LINKABLE = ['cvRoast', 'coverLetter', 'salary', 'mockInterview'] as const;
type LinkableFeature = (typeof LINKABLE)[number];

function linkableTable(feature: LinkableFeature): PrepTable {
  return PREP_TABLES.find((table) => prepStepOf(table) === feature)!;
}

const linkableFeature = v.union(
  ...(LINKABLE.map((feature) => v.literal(feature)) as [VLiteral<LinkableFeature>, ...VLiteral<LinkableFeature>[]]),
);

/**
 * "¿Es para <empresa>?": attach a finished tool run to one of the caller's
 * applications so its prep checklist counts it. Both rows must belong to the
 * caller; a run already linked to another application is not moved.
 */
export const linkToolRun = mutation({
  args: { feature: linkableFeature, resultId: v.string(), jobApplicationId: v.id('jobApplications') },
  returns: v.null(),
  handler: async (ctx, { feature, resultId, jobApplicationId }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const table = linkableTable(feature);
    const row = await requireOwned(ctx, table, ctx.db.normalizeId(table, resultId), userId, 'Result not found');
    const job = await requireOwned(ctx, 'jobApplications', jobApplicationId, userId, 'Job application not found');
    if (row.jobApplicationId === jobApplicationId) return null;
    if (row.jobApplicationId) throw new ConvexError('Already linked to another application');

    await ctx.db.patch(row._id, { jobApplicationId } as never);
    await writeJobApplication(ctx, job, { linkedStep: feature }, 'link');
    return null;
  },
});

/** Aspiration answers store a role value, or 'same' to keep the current one. */
export function resolveTargetRole(profile: Doc<'userProfiles'>['structuredProfile']): string | null {
  const aspiration = profile?.aspirations?.targetRole?.trim();
  if (aspiration && aspiration !== 'same') return aspiration;
  return profile?.targetRole?.trim() || null;
}

/**
 * Context the tools prefill so they stop re-asking what onboarding already
 * knows: target role, level, experience, skills, a location and the latest
 * saved Mi CV. Only the caller's own rows; enumerated or short values only.
 */
/** How many of the latest applications the prefill looks through for a location. */
const PREFILL_JOB_SCAN = 50;

export const getToolPrefill = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const [profile, firstTargetRole, latestSalary, recentJobs, latestResume] = await Promise.all([
      ctx.db
        .query('userProfiles')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .first(),
      // "My target roles" from Self Mapping, oldest first: the role the user picked first.
      ctx.db
        .query('targetRoles')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .first(),
      ctx.db
        .query('salaryAnalyses')
        .withIndex('by_user', (q) => q.eq('userId', userId))
        .order('desc')
        .first(),
      // A bounded look at the latest applications: a filter would scan every row until one has a location.
      ctx.db
        .query('jobApplications')
        .withIndex('by_userId', (q) => q.eq('userId', userId))
        .order('desc')
        .take(PREFILL_JOB_SCAN),
      ctx.db
        .query('resumeDocuments')
        .withIndex('by_user_created', (q) => q.eq('userId', userId))
        .order('desc')
        .first(),
    ]);
    const structured = profile?.structuredProfile;
    const latestJobWithLocation = recentJobs.find((job) => job.location !== undefined);
    return {
      targetRole: resolveTargetRole(structured) ?? (firstTargetRole?.title.trim() || null),
      seniority: structured?.aspirations?.targetSeniority ?? structured?.seniorityLevel ?? null,
      currentSeniority: structured?.seniorityLevel ?? null,
      yearsOfExperience: structured?.yearsOfExperience ?? null,
      skills: (structured?.keySkills ?? []).slice(0, 10),
      location: latestSalary?.formData.location?.trim() || latestJobWithLocation?.location?.trim() || null,
      latestResume: latestResume ? { id: latestResume._id, title: latestResume.title } : null,
    };
  },
});

// ── "Tu búsqueda" home: weekly plan, streak, numbers ──

const PLAN_LOOKBACK_WEEKS = 26;
const MAX_MANUAL_ENTRIES = 60;
const MAX_CELEBRATED = 120;

/** Tool goals and the table whose rows (by `createdAt`) count for them. */
const TOOL_GOAL_TABLES = { interviewPrep: 'mockInterviews', cvReview: 'cvRoasts' } as const;
type ToolGoal = keyof typeof TOOL_GOAL_TABLES;
/**
 * Rows read for the current week, whose `done` count is shown; a past week
 * only needs to reach its target (at most MAX_TARGET). A count that reaches
 * the cap is a lower bound: the goal carries `doneCapped` (the MCP says
 * "at least"); the home card never shows more than the target (at most 20).
 */
export const CURRENT_WEEK_READ_CAP = 100;
/** Weeks `planStreak` returns as `recent`. */
const RECENT_WEEKS = 4;

/** `createdAt` of the caller's rows of `table` in [start, end), at most `cap` of them. */
async function createdAtInRange(
  ctx: Ctx,
  userId: Id<'users'>,
  table: (typeof TOOL_GOAL_TABLES)[ToolGoal],
  start: number,
  end: number,
  cap: number,
): Promise<number[]> {
  const rows = await ctx.db
    .query(table)
    .withIndex('by_user_created', (q) => q.eq('userId', userId).gte('createdAt', start).lt('createdAt', end))
    .take(cap);
  return rows.map((row) => row.createdAt);
}

/**
 * Everything the plan measures, from the caller's own rows. A tool goal reads
 * its table week by week, newest first, through the index range of that week
 * and only as many rows as the week needs (its target; more for the current
 * week, whose count is shown). The walk stops once the streak and the recent
 * weeks are settled: older weeks cannot change the plan. `capped`: the tool
 * goals whose current-week count reached `CURRENT_WEEK_READ_CAP`.
 */
async function loadPlanActivity(
  ctx: Ctx,
  userId: Id<'users'>,
  goals: WeeklyGoal[],
  jobs: JobsWithPrep,
  prefs: Doc<'jobSearchPreferences'> | null,
  now: number,
  searchStart: number,
): Promise<{ activity: PlanActivity; capped: Set<string> }> {
  const capped = new Set<string>();
  const activity: PlanActivity = {
    sent: jobs
      .filter(({ doc }) => doc.appliedAt !== undefined)
      .map(({ doc, prep }) => ({ at: doc.appliedAt!, tailored: prep.resume || prep.coverLetter })),
    saved: jobs.map(({ doc }) => doc.createdAt),
    mockInterviews: [],
    cvRoasts: [],
    manual: prefs?.manualProgress ?? [],
  };
  const toolGoals = goals.filter((goal): goal is WeeklyGoal & { type: ToolGoal } => goal.type in TOOL_GOAL_TABLES);
  if (toolGoals.length === 0) return { activity, capped };
  const current = weekStartOf(now);
  const firstWeek = weekStartOf(searchStart);
  for (let i = 0; i < PLAN_LOOKBACK_WEEKS; i++) {
    // The week boundaries of `planStreak` and `goalProgress` (Madrid weeks, clock changes included).
    const weekStart = weekStartOf(current - i * WEEK_MS + WEEK_MS / 2);
    if (weekStart < firstWeek) break;
    const weekEnd = weekStartOf(weekStart + WEEK_MS + WEEK_MS / 2);
    const reads = await Promise.all(
      toolGoals.map((goal) =>
        createdAtInRange(
          ctx,
          userId,
          TOOL_GOAL_TABLES[goal.type],
          weekStart,
          weekEnd,
          i === 0 ? Math.max(CURRENT_WEEK_READ_CAP, goal.target) : goal.target,
        ),
      ),
    );
    toolGoals.forEach((goal, index) => {
      activity[TOOL_GOAL_TABLES[goal.type]].push(...reads[index]);
      if (i === 0 && reads[index].length >= CURRENT_WEEK_READ_CAP) capped.add(goal.type);
    });
    // An unmet past week ends the streak; the recent weeks are shown whatever happens.
    const met = goalProgress(goals, activity, weekStart).every((goal) => goal.met);
    if (!met && i >= 1 && i >= RECENT_WEEKS - 1) break;
  }
  return { activity, capped };
}

export async function resolvePlan(ctx: Ctx, userId: Id<'users'>, now = Date.now(), preloaded?: JobsWithPrep) {
  const [profile, prefs, jobs] = await Promise.all([
    ctx.db
      .query('userProfiles')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first(),
    getPreferences(ctx, userId),
    preloaded ?? loadJobsWithPrep(ctx, userId),
  ]);
  const planProfile = planProfileFor(profile?.structuredProfile);
  const custom = prefs?.weeklyGoals ? sanitizeGoals(prefs.weeklyGoals) : null;
  const goals = custom ?? DEFAULT_GOALS[planProfile];
  const firstJob = jobs.reduce((min, { doc }) => Math.min(min, doc.createdAt), Number.POSITIVE_INFINITY);
  const searchStart = Math.min(profile?.createdAt ?? now, firstJob);
  const { activity, capped } = await loadPlanActivity(ctx, userId, goals, jobs, prefs, now, searchStart);
  const weekStart = weekStartOf(now);
  // A capped count means "at least done": readers must not present it as an exact total.
  const progress = goalProgress(goals, activity, weekStart).map((goal) =>
    capped.has(goal.type) ? { ...goal, doneCapped: true as const } : goal,
  );
  const streak = planStreak(goals, activity, now, searchStart, PLAN_LOOKBACK_WEEKS);
  return {
    profile,
    prefs,
    jobs,
    plan: {
      weekStart,
      week: searchWeekNumber(searchStart, now),
      planProfile,
      isCustom: custom !== null,
      goals: progress,
      ...streak,
    },
  };
}

/** One round trip for the "Tu búsqueda" home. Only the caller's rows. */
export const getHome = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const now = Date.now();
    // Every application, not the latest JOB_LIMIT: the counts must match the
    // sidebar badge (getMyOpenCount) and /applications, which count them all.
    const docs = await ctx.db
      .query('jobApplications')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .order('desc')
      .take(APPLICATION_COUNT_LIMIT);
    const latest = await loadJobsWithPrep(ctx, userId, docs.slice(0, JOB_LIMIT));
    const [user, { plan, jobs }, nextAction] = await Promise.all([
      ctx.db.get(userId),
      resolvePlan(ctx, userId, now, latest),
      computeNextAction(ctx, userId, now, latest),
    ]);
    // Same rules as the /applications Desglose funnel: everything ever sent
    // (rejected ones included), ever interviewed, ever offered; `saved` is what
    // is still to send and was never sent, so a row moved back is not in both.
    // The status filters on /applications count the current status only, so
    // the UI labels these differently ("Enviadas", not "Aplicadas").
    const { total } = channelFunnel(docs);
    const numbers = {
      saved: docs.filter((job) => isPrepStage(job.status) && !wasSent(job)).length,
      applied: total.sent,
      interviews: total.interviewed,
      offers: total.offers,
    };
    const open = jobs
      .filter(({ doc }) => isOpen(doc.status))
      .map((job) => ({ ...job, followUp: followUpDue(job.doc, now) }))
      .sort((a, b) => b.doc.updatedAt - a.doc.updatedAt);
    return {
      firstName: user?.name?.trim().split(/\s+/)[0] ?? null,
      plan,
      nextAction,
      numbers,
      openCount: docs.filter((job) => isOpen(job.status)).length,
      applications: open.slice(0, 5).map(({ doc, prep, followUp }) => ({
        id: doc._id,
        company: doc.company,
        role: doc.role,
        status: displayStatus(doc.status),
        appliedAt: doc.appliedAt ?? null,
        interviewAt: doc.interviewAt ?? null,
        createdAt: doc.createdAt,
        prep,
        prepCount: Object.values(prep).filter(Boolean).length,
        followUpDue: followUp !== null,
      })),
      followUps: open
        .flatMap(({ doc, followUp }) => (followUp ? [{ id: doc._id, company: doc.company, days: followUp.days }] : []))
        .slice(0, 3),
    };
  },
});

const goalInput = v.object({ type: v.string(), target: v.number() });

/** Edit the weekly goals; `null` goes back to the defaults for the profile. */
export const setWeeklyGoals = mutation({
  args: { goals: v.union(v.array(goalInput), v.null()) },
  returns: v.null(),
  handler: async (ctx, { goals }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const clean = goals === null ? undefined : sanitizeGoals(goals);
    if (clean === null) throw new ConvexError('Invalid goals');
    const prefs = await ensurePreferences(ctx, userId);
    await ctx.db.patch(prefs._id, { weeklyGoals: clean, updatedAt: Date.now() });
    return null;
  },
});

/** Check off (or undo) a goal with no product signal, such as networking, for this week. */
export const logManualGoal = mutation({
  args: { type: v.string(), delta: v.union(v.literal(1), v.literal(-1)) },
  returns: v.number(),
  handler: async (ctx, { type, delta }) => {
    const userId = await requireAuthenticatedUser(ctx);
    if (!isGoalType(type) || !MANUAL_GOALS.has(type)) throw new ConvexError('Not a manual goal');
    const prefs = await ensurePreferences(ctx, userId);
    const weekStart = weekStartOf(Date.now());
    const entries = prefs.manualProgress ?? [];
    const matchesWeek = (entry: (typeof entries)[number]) =>
      weekStartOf(entry.weekStart + WEEK_MS / 2) === weekStart && entry.type === type;
    const current = entries.filter(matchesWeek).reduce((total, entry) => total + entry.count, 0);
    const count = Math.min(MAX_TARGET, Math.max(0, current + delta));
    const manualProgress = [...entries.filter((entry) => !matchesWeek(entry)), { weekStart, type, count }].slice(
      -MAX_MANUAL_ENTRIES,
    );
    await ctx.db.patch(prefs._id, { manualProgress, updatedAt: Date.now() });
    return count;
  },
});

/**
 * Called when the home shows the plan: marks the user active (for reminder
 * emails) and records, once each and verified here, the goals met this week
 * and a kept streak week, awarding the 4-week streak badge.
 */
export const ackPlanProgress = mutation({
  args: {},
  returns: v.object({ newlyCompleted: v.array(v.string()), streakKept: v.boolean() }),
  handler: async (ctx) => {
    const userId = await requireAuthenticatedUser(ctx);
    const now = Date.now();
    const { plan } = await resolvePlan(ctx, userId, now);
    const prefs = await ensurePreferences(ctx, userId);
    const celebrated = new Set(prefs.celebrated ?? []);
    const newlyCompleted: string[] = [];
    for (const goal of plan.goals) {
      const key = `${plan.weekStart}:${goal.type}`;
      if (goal.met && !celebrated.has(key)) {
        celebrated.add(key);
        newlyCompleted.push(goal.type);
        await recordJobSearchEvent(ctx, userId, 'weekly_plan_goal_completed', { goal: goal.type });
      }
    }
    const streakKey = `${plan.weekStart}:streak`;
    const streakKept = plan.currentMet && !celebrated.has(streakKey);
    if (streakKept) {
      celebrated.add(streakKey);
      await recordJobSearchEvent(ctx, userId, 'streak_week_kept', { weeks: plan.streak });
      await ctx.runMutation(internal.achievements.checkAndAward, {
        userId,
        trigger: 'streak',
        streakWeeks: plan.streak,
      });
    }
    await ctx.db.patch(prefs._id, {
      celebrated: [...celebrated].slice(-MAX_CELEBRATED),
      lastSeenAt: now,
      updatedAt: now,
    });
    return { newlyCompleted, streakKept };
  },
});

/**
 * Reminder emails for the caller: on or off (the email's one-click link turns
 * them off too); `addressSuppressed` when Resend reported the address as
 * bouncing, suppressed or marked as spam, so nothing is sent whatever the
 * switch says until an admin lifts it (lib/reminderRecipient.ts); and
 * `firstPlanPending` while a first Monday plan will really go out (same
 * checks as the senders: flag, allowlist, `reminderRecipient`) and none has
 * yet, so the home can say it is coming (`RemindersNotice`).
 */
export const getReminderSettings = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const prefs = await getPreferences(ctx, userId);
    const { recipient, addressSuppressed } = await reminderAddressStatus(ctx, userId);
    return {
      remindersOn: !prefs?.remindersOptOut,
      addressSuppressed,
      firstPlanPending:
        prefs?.lastWeeklyEmailFor === undefined && recipient !== null && canSendJobSearchEmail(recipient.email),
    };
  },
});

/**
 * Turn the caller's reminder emails on or off, and say whether any can reach
 * them (`addressSuppressed`: a suppression the switch never lifts, see
 * lib/reminderRecipient.ts).
 */
export const setRemindersOn = mutation({
  args: { on: v.boolean() },
  returns: v.object({ remindersOn: v.boolean(), addressSuppressed: v.boolean() }),
  handler: async (ctx, { on }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const prefs = await ensurePreferences(ctx, userId);
    await ctx.db.patch(prefs._id, { remindersOptOut: !on, updatedAt: Date.now() });
    const { addressSuppressed } = await reminderAddressStatus(ctx, userId);
    return { remindersOn: on, addressSuppressed };
  },
});

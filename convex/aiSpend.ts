import { v } from 'convex/values';
import { internalMutation, internalQuery, mutation } from './_generated/server';
import { aiUsageTotalsValidator, recordAiSpend, recordModelCallSpend } from './lib/aiSpend';
import { requireAuthenticatedUser } from './lib/authHelpers';
import { requireBridgeSecret } from './lib/bridgeAuth';
import { ASSISTANT_MODEL, VOICE_COACH_MODEL } from '../src/lib/constants/ai-models';

/**
 * Record a synchronous user-MCP call (`aiJob.runSync`), which has no job row
 * to carry its usage. Background jobs record theirs in `completeJob` / `failJob`.
 */
export const recordUsage = internalMutation({
  args: { userId: v.optional(v.id('users')), usage: aiUsageTotalsValidator },
  returns: v.null(),
  handler: async (ctx, { userId, usage }) => {
    await recordAiSpend(ctx, userId, usage);
    return null;
  },
});

/**
 * Record one provider call made inside Convex without an aiJobs row (session
 * titles), priced from the registry and clamped like every other model call.
 */
export const recordModelCall = internalMutation({
  args: {
    userId: v.optional(v.id('users')),
    call: v.object({ model: v.string(), inputTokens: v.number(), outputTokens: v.number() }),
  },
  returns: v.null(),
  handler: async (ctx, { userId, call }) => {
    await recordModelCallSpend(ctx, userId, call);
    return null;
  },
});

/** The model each Next.js-side source runs, fixed here so the caller cannot pick the price. */
const SERVER_USAGE_MODELS = {
  assistant: ASSISTANT_MODEL,
  // When the live coach's tip could not be recorded on the call.
  voiceCoach: VOICE_COACH_MODEL,
} as const;

/**
 * Record the tokens a Next.js route spent on OpenAI for the signed-in user
 * (the assistant; the live coach records through `voiceInterviews.recordCoachTip`
 * and falls back to this when that write fails). Bridge-gated: only our own server routes
 * may write the ledger, and the cost is priced here from the source's model.
 */
export const recordServerUsage = mutation({
  args: {
    bridgeSecret: v.optional(v.string()),
    source: v.union(v.literal('assistant'), v.literal('voiceCoach')),
    inputTokens: v.number(),
    outputTokens: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { bridgeSecret, source, inputTokens, outputTokens }) => {
    requireBridgeSecret(bridgeSecret);
    const userId = await requireAuthenticatedUser(ctx);
    await recordModelCallSpend(ctx, userId, { model: SERVER_USAGE_MODELS[source], inputTokens, outputTokens });
    return null;
  },
});

const MAX_DIGEST_USERS = 10;

/**
 * One day of the ledger for the daily digest: the total, and the users whose
 * own spend reached `userThresholdUsd`, dearest first. Emails are for the
 * admin-only digest; nothing else about the user leaves this query.
 */
export const getDigestData = internalQuery({
  args: { day: v.string(), userThresholdUsd: v.number() },
  returns: v.object({
    total: v.object({ jobs: v.number(), inputTokens: v.number(), outputTokens: v.number(), costUsd: v.number() }),
    usersOverThreshold: v.array(v.object({ email: v.string(), jobs: v.number(), costUsd: v.number() })),
  }),
  handler: async (ctx, { day, userThresholdUsd }) => {
    const rows = await ctx.db
      .query('aiSpendDaily')
      .withIndex('by_day_user', (q) => q.eq('day', day))
      .collect();
    const totalRow = rows.find((row) => row.userId === undefined);
    const heavy = rows
      .filter((row) => row.userId !== undefined && row.costUsd >= userThresholdUsd)
      .sort((a, b) => b.costUsd - a.costUsd)
      .slice(0, MAX_DIGEST_USERS);
    const usersOverThreshold = await Promise.all(
      heavy.map(async (row) => {
        const user = row.userId ? await ctx.db.get(row.userId) : null;
        return { email: user?.email ?? String(row.userId), jobs: row.jobs, costUsd: row.costUsd };
      }),
    );
    return {
      total: {
        jobs: totalRow?.jobs ?? 0,
        inputTokens: totalRow?.inputTokens ?? 0,
        outputTokens: totalRow?.outputTokens ?? 0,
        costUsd: totalRow?.costUsd ?? 0,
      },
      usersOverThreshold,
    };
  },
});

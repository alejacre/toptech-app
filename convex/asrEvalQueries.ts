import { internalMutation, internalQuery, query } from './_generated/server';
import { v } from 'convex/values';
import { requireAdmin } from './lib/authHelpers';

/**
 * Data layer for the ASR eval harness (#3). The eval itself runs in a Node
 * action (asrEval.ts) and calls these internal functions to read samples and
 * write results; the admin MCP reads them through the public query. Samples
 * are managed from the Convex dashboard.
 */

// --- internal: used by the runAsrEval action ---

/**
 * Admin gate for the Node eval action, which has no ctx.db of its own.
 * Throws via requireAdmin unless the caller is an authenticated admin.
 */
export const assertAdminAndListSamples = internalQuery({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    return ctx.db.query('asrEvalSamples').collect();
  },
});

export const recordResult = internalMutation({
  args: {
    id: v.id('asrEvalSamples'),
    wer: v.number(),
    hypothesis: v.string(),
    latencyMs: v.number(),
  },
  handler: async (ctx, { id, wer, hypothesis, latencyMs }) => {
    await ctx.db.patch(id, {
      lastWer: wer,
      lastHypothesis: hypothesis,
      lastLatencyMs: latencyMs,
      lastEvaluatedAt: Date.now(),
      lastError: undefined,
    });
  },
});

export const recordError = internalMutation({
  args: { id: v.id('asrEvalSamples'), error: v.string() },
  handler: async (ctx, { id, error }) => {
    await ctx.db.patch(id, { lastError: error, lastEvaluatedAt: Date.now() });
  },
});

// --- public, admin-gated: dashboard read ---

/**
 * Eval dataset + aggregate WER for the admin dashboard.
 */
export const getEvalResults = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const samples = await ctx.db.query('asrEvalSamples').collect();

    const scored = samples.filter((s) => typeof s.lastWer === 'number');
    const meanWer =
      scored.length === 0
        ? null
        : Math.round((scored.reduce((a, s) => a + (s.lastWer ?? 0), 0) / scored.length) * 1000) / 1000;

    return {
      sampleCount: samples.length,
      evaluatedCount: scored.length,
      meanWer,
      samples: samples.map((s) => ({
        id: s._id,
        label: s.label,
        locale: s.locale,
        wer: s.lastWer ?? null,
        latencyMs: s.lastLatencyMs ?? null,
        evaluatedAt: s.lastEvaluatedAt ?? null,
        error: s.lastError ?? null,
      })),
    };
  },
});

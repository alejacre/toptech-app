import { ConvexError, v } from 'convex/values';
import { mutation, query, type MutationCtx } from './_generated/server';
import { requireAdmin } from './lib/authHelpers';
import { isPayingEmail } from './lib/billingHelpers';
import { requireBridgeSecret } from './lib/bridgeAuth';
import { careerDiagnosticOriginValidator } from './lib/careerDiagnostic';
import { DIAGNOSTIC_FORMS } from '../src/lib/career-diagnostic/engine';
import { canonicalReferrerHost, REFERRAL_LABEL } from './lib/acquisition';
import { bumpDailyCounter, dayWindow } from './lib/dailyCounter';
import { utcDay } from './lib/utils';
import { diagnosticSourceLabel, DIRECT_SOURCE, normalizeOrigin } from '../src/lib/career-diagnostic/origin';

/**
 * Career diagnostic funnel by traffic source: started → completed (answered
 * every question) → lead (submitted the form) → paid (that email has an
 * active paid plan now). Starts and completions are anonymous daily
 * counters reported by the page through /api/career-diagnostic/funnel; leads
 * and paid come from `careerDiagnosticLeads`, one per email.
 */

const MAX_LOOKBACK_DAYS = 90;
/**
 * Bound on lead rows read per call (newest first); each distinct email also
 * costs a billing lookup. Past it the result says `truncated`.
 */
export const DIAGNOSTIC_LEAD_SCAN_LIMIT = 2000;
/**
 * Distinct sources counted per UTC day, once for `utm_source` values and once,
 * separately, for referring sites. The beacon is anonymous, so a crafted
 * `utm_source` or referrer per request would otherwise add a counter row each
 * time; sources past their cap share the `(other)` row. `(direct)` is a
 * single label and is never capped.
 */
export const DIAGNOSTIC_SOURCES_PER_DAY = 50;
/** Report row of the sources past the daily cap. Real labels never start with `(`. */
export const OTHER_SOURCE = '(other)';
/** Bound on counter rows read per report (newest days first); past it the result says `truncated`. */
export const DIAGNOSTIC_COUNTER_SCAN_LIMIT = 10000;
const STEPS = ['started', 'completed'] as const;
const FORMS = ['short', 'long'] as const;
/** Every `(referral: …)` label sorts in [REFERRAL_PREFIX, REFERRAL_END): '!' follows the prefix's trailing space. */
const REFERRAL_PREFIX = '(referral: ';
const REFERRAL_END = '(referral:!';

type Step = (typeof STEPS)[number];
type Form = (typeof FORMS)[number];

/** Server-bridge only; the route applies the IP rate limit and the crawler filter. */
export const record = mutation({
  args: {
    bridgeSecret: v.optional(v.string()),
    step: v.union(v.literal('started'), v.literal('completed')),
    formVersion: v.string(),
    origin: careerDiagnosticOriginValidator,
  },
  returns: v.null(),
  handler: async (ctx, { bridgeSecret, step, formVersion, origin }) => {
    requireBridgeSecret(bridgeSecret);
    if (!Object.prototype.hasOwnProperty.call(DIAGNOSTIC_FORMS, formVersion))
      throw new ConvexError({ code: 'INVALID_FORM' });
    const form = DIAGNOSTIC_FORMS[formVersion].kind;
    const now = Date.now();
    const day = utcDay(now);
    const label = diagnosticSourceLabel(normalizeOrigin(origin));
    // The common case, a source already counted today, needs no cap check.
    const counted = (await counterRow(ctx, day, step, form, label)) !== null;
    const source = counted || label === DIRECT_SOURCE || (await dayHasRoomFor(ctx, day, label)) ? label : OTHER_SOURCE;
    await bumpDailyCounter(ctx, 'diagnosticFunnelDailyCounts', { step, form, source }, now);
    return null;
  },
});

function counterRow(ctx: MutationCtx, day: string, step: Step, form: Form, source: string) {
  return ctx.db
    .query('diagnosticFunnelDailyCounts')
    .withIndex('by_key', (q) => q.eq('day', day).eq('step', step).eq('form', form).eq('source', source))
    .first();
}

/**
 * Whether `label` fits in its day's cap: already counted under another step
 * or form, or fewer than the cap distinct sources of its kind so far. A
 * `utm_source` never starts with `(`, so the two source ranges around `(`
 * hold only utm sources; referring sites are the `(referral: …)` range. Each
 * kind is counted apart, however many rows the other kind or `(other)` has.
 */
async function dayHasRoomFor(ctx: MutationCtx, day: string, label: string): Promise<boolean> {
  const pairs = STEPS.flatMap((step) => FORMS.map((form) => [step, form] as const));
  const counted = await Promise.all(pairs.map(([step, form]) => counterRow(ctx, day, step, form, label)));
  if (counted.some(Boolean)) return true;

  const referral = REFERRAL_LABEL.test(label);
  const seen = new Set<string>();
  for (const [step, form] of pairs) {
    const rows = await Promise.all(
      referral
        ? [
            ctx.db
              .query('diagnosticFunnelDailyCounts')
              .withIndex('by_key', (q) =>
                q
                  .eq('day', day)
                  .eq('step', step)
                  .eq('form', form)
                  .gte('source', REFERRAL_PREFIX)
                  .lt('source', REFERRAL_END),
              )
              .take(DIAGNOSTIC_SOURCES_PER_DAY),
          ]
        : [
            ctx.db
              .query('diagnosticFunnelDailyCounts')
              .withIndex('by_key', (q) => q.eq('day', day).eq('step', step).eq('form', form).lt('source', '('))
              .take(DIAGNOSTIC_SOURCES_PER_DAY),
            ctx.db
              .query('diagnosticFunnelDailyCounts')
              .withIndex('by_key', (q) => q.eq('day', day).eq('step', step).eq('form', form).gte('source', ')'))
              .take(DIAGNOSTIC_SOURCES_PER_DAY),
          ],
    );
    for (const row of rows.flat()) seen.add(row.source);
  }
  return seen.size < DIAGNOSTIC_SOURCES_PER_DAY;
}

/** Counter rows written before referral hosts were canonical carry the raw host. */
function canonicalCounterSource(source: string): string {
  const referral = REFERRAL_LABEL.exec(source);
  return referral ? `(referral: ${canonicalReferrerHost(referral[1])})` : source;
}

type Stage = { started: number; completed: number; leads: number; paid: number };

function emptyStage(): Stage {
  return { started: 0, completed: 0, leads: 0, paid: 0 };
}

/** Admin: the funnel of the last `days` days (default 30), per source, busiest first. */
export const get = query({
  args: { days: v.optional(v.number()) },
  handler: async (ctx, { days = 30 }) => {
    await requireAdmin(ctx);
    const { window, sinceDay, sinceMs } = dayWindow(days, MAX_LOOKBACK_DAYS);

    const bySource = new Map<string, Stage>();
    const stageOf = (source: string) => {
      const stage = bySource.get(source) ?? emptyStage();
      bySource.set(source, stage);
      return stage;
    };

    const counterRows = await ctx.db
      .query('diagnosticFunnelDailyCounts')
      .withIndex('by_day', (q) => q.gte('day', sinceDay))
      .order('desc')
      .take(DIAGNOSTIC_COUNTER_SCAN_LIMIT + 1);
    for (const row of counterRows.slice(0, DIAGNOSTIC_COUNTER_SCAN_LIMIT)) {
      stageOf(canonicalCounterSource(row.source))[row.step] += row.count;
    }

    // Newest rows within the bound, then walked oldest first so each email
    // counts once, under the source it first came from.
    const leads = await ctx.db
      .query('careerDiagnosticLeads')
      .withIndex('by_createdAt', (q) => q.gte('createdAt', sinceMs))
      .order('desc')
      .take(DIAGNOSTIC_LEAD_SCAN_LIMIT + 1);
    const truncated = counterRows.length > DIAGNOSTIC_COUNTER_SCAN_LIMIT || leads.length > DIAGNOSTIC_LEAD_SCAN_LIMIT;
    const seen = new Set<string>();
    for (const lead of leads.slice(0, DIAGNOSTIC_LEAD_SCAN_LIMIT).reverse()) {
      if (seen.has(lead.email)) continue;
      seen.add(lead.email);
      const stage = stageOf(diagnosticSourceLabel(lead.origin));
      stage.leads += 1;
      if (await isPayingEmail(ctx.db, lead.email)) stage.paid += 1;
    }

    const sources = [...bySource.entries()]
      .map(([source, stage]) => ({ source, ...stage }))
      .sort((a, b) => b.started - a.started || b.leads - a.leads || a.source.localeCompare(b.source));
    const totals = sources.reduce(
      (sum, s) => ({
        started: sum.started + s.started,
        completed: sum.completed + s.completed,
        leads: sum.leads + s.leads,
        paid: sum.paid + s.paid,
      }),
      emptyStage(),
    );
    return { days: window, totals, sources, truncated };
  },
});

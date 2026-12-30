import { v, type Infer } from 'convex/values';
import type { MutationCtx } from '../_generated/server';
import type { Id } from '../_generated/dataModel';
import { escapeHtml } from './html';
import { estimateCostUsd } from '../../src/lib/constants/ai-models';
import { utcDay } from './utils';

/**
 * Daily AI spend ledger. Each terminal job, each synchronous MCP
 * call, each assistant turn, live-coach tip and session title adds its tokens
 * and registry-priced cost to the day's total row and to the user's row, which
 * the daily digest reads (`sendErrorDigest`). The realtime voice call, Whisper
 * and TTS are not token-priced and are not in the ledger.
 *
 * One total row per day means every completion in a day writes the same
 * document. At low volume that contention is
 * negligible; shard the total if it ever shows up as OCC retries.
 */

export const aiUsageTotalsValidator = v.object({
  inputTokens: v.number(),
  outputTokens: v.number(),
  costUsd: v.number(),
});

export type AiUsageTotals = Infer<typeof aiUsageTotalsValidator>;

async function addToRow(
  ctx: MutationCtx,
  day: string,
  userId: Id<'users'> | undefined,
  usage: AiUsageTotals,
  now: number,
): Promise<void> {
  const row = await ctx.db
    .query('aiSpendDaily')
    .withIndex('by_day_user', (q) => q.eq('day', day).eq('userId', userId))
    .first();
  if (row) {
    await ctx.db.patch(row._id, {
      jobs: row.jobs + 1,
      inputTokens: row.inputTokens + usage.inputTokens,
      outputTokens: row.outputTokens + usage.outputTokens,
      costUsd: row.costUsd + usage.costUsd,
      updatedAt: now,
    });
    return;
  }
  await ctx.db.insert('aiSpendDaily', {
    day,
    ...(userId && { userId }),
    jobs: 1,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    costUsd: usage.costUsd,
    updatedAt: now,
  });
}

/** Add one job's or one sync call's usage to today's total and, when known, its user's row. */
export async function recordAiSpend(
  ctx: MutationCtx,
  userId: Id<'users'> | undefined,
  usage: AiUsageTotals,
  now = Date.now(),
): Promise<void> {
  const day = utcDay(now);
  await addToRow(ctx, day, undefined, usage, now);
  if (userId) await addToRow(ctx, day, userId, usage, now);
}

/** Largest token count one recorded call may claim, so a bad caller cannot blow up the ledger. */
const MAX_CALL_TOKENS = 5_000_000;

function tokenCount(raw: number): number {
  return Number.isFinite(raw) ? Math.min(MAX_CALL_TOKENS, Math.max(0, Math.floor(raw))) : 0;
}

/** One provider call, as the model that served it billed it. */
export interface ModelCallUsage {
  model: string;
  inputTokens: number;
  outputTokens: number;
}

/**
 * The ledger's price of one provider call: tokens clamped, cost from the model
 * registry, so no caller ever supplies a cost. Every spend path prices here.
 */
export function priceModelCall(call: ModelCallUsage): AiUsageTotals {
  const inputTokens = tokenCount(call.inputTokens);
  const outputTokens = tokenCount(call.outputTokens);
  return { inputTokens, outputTokens, costUsd: estimateCostUsd(call.model, inputTokens, outputTokens) };
}

/** Sums the calls of one job or sync run, each priced on the model that served it. */
export function createUsageTally(): { add: (call: ModelCallUsage) => void; totals: AiUsageTotals } {
  const totals: AiUsageTotals = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
  return {
    totals,
    add: (call) => {
      const priced = priceModelCall(call);
      totals.inputTokens += priced.inputTokens;
      totals.outputTokens += priced.outputTokens;
      totals.costUsd += priced.costUsd;
    },
  };
}

/**
 * Record one provider call that has no aiJobs row (assistant, live coach,
 * session titles).
 */
export async function recordModelCallSpend(
  ctx: MutationCtx,
  userId: Id<'users'> | undefined,
  call: ModelCallUsage,
  now = Date.now(),
): Promise<void> {
  const usage = priceModelCall(call);
  if (usage.inputTokens === 0 && usage.outputTokens === 0) return;
  await recordAiSpend(ctx, userId, usage, now);
}

/** Defaults for a low-volume deployment. */
const DEFAULT_DAILY_SPEND_ALERT_USD = 10;
const DEFAULT_USER_DAILY_SPEND_ALERT_USD = 2;

function positiveNumber(raw: string | undefined, fallback: number): number {
  const value = Number(raw);
  return raw !== undefined && raw.trim() !== '' && Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * Budget alert thresholds, from the Convex env:
 * `AI_DAILY_SPEND_ALERT_USD` for the day total and `AI_USER_DAILY_SPEND_ALERT_USD`
 * for one account. An unset or invalid value keeps the default, so a typo can
 * never switch the alert off.
 */
export function spendAlertThresholds(env: Record<string, string | undefined>): {
  dailyUsd: number;
  userDailyUsd: number;
} {
  return {
    dailyUsd: positiveNumber(env.AI_DAILY_SPEND_ALERT_USD, DEFAULT_DAILY_SPEND_ALERT_USD),
    userDailyUsd: positiveNumber(env.AI_USER_DAILY_SPEND_ALERT_USD, DEFAULT_USER_DAILY_SPEND_ALERT_USD),
  };
}

export interface AiSpendDigestData {
  total: { jobs: number; inputTokens: number; outputTokens: number; costUsd: number };
  usersOverThreshold: Array<{ email: string; jobs: number; costUsd: number }>;
}

function usd(value: number): string {
  return `USD ${value.toFixed(2)}`;
}

/** The digest's AI spend block, and whether it is an alert (day or a user over threshold). */
export function renderAiSpendDigest(
  day: string,
  data: AiSpendDigestData,
  thresholds: { dailyUsd: number; userDailyUsd: number },
): { html: string; alert: boolean } {
  const dayOver = data.total.costUsd >= thresholds.dailyUsd;
  const alert = dayOver || data.usersOverThreshold.length > 0;
  const summary = `${usd(data.total.costUsd)} en ${data.total.jobs} trabajo(s) el ${day} (UTC),
    ${data.total.inputTokens.toLocaleString('es-ES')} tokens de entrada y
    ${data.total.outputTokens.toLocaleString('es-ES')} de salida.`;
  const dayLine = dayOver
    ? `<p style="margin:0 0 8px;color:#991b1b;font-weight:600">El gasto del día supera el umbral de ${usd(thresholds.dailyUsd)}.</p>`
    : '';
  const users =
    data.usersOverThreshold.length > 0
      ? `<p style="margin:8px 0 4px;color:#991b1b;font-size:13px">Cuentas por encima de ${usd(thresholds.userDailyUsd)}:</p>
        <ul style="margin:0;padding-left:18px;color:#7f1d1d;font-size:12px">
          ${data.usersOverThreshold
            .map((user) => `<li>${escapeHtml(user.email)}: ${usd(user.costUsd)} en ${user.jobs} trabajo(s)</li>`)
            .join('')}
        </ul>`
      : '';
  const tone = alert ? 'border:1px solid #dc2626;background:#fef2f2' : 'border:1px solid #e5e5e5;background:#fafafa';
  const html = `<div style="margin-top:24px;padding:16px;border-radius:8px;${tone}">
      <h3 style="margin:0 0 8px;color:#1a1a1a">${alert ? 'Alerta de gasto de IA' : 'Gasto de IA'}</h3>
      ${dayLine}
      <p style="margin:0;color:#404040;font-size:13px">${summary}</p>
      ${users}
      <p style="margin:8px 0 0;color:#737373;font-size:11px">Estimado con los precios del registro de modelos; incluye trabajos de IA, MCP, asistente, coach en vivo y títulos; no incluye la llamada de voz en tiempo real (audio por minuto), Whisper ni TTS.</p>
    </div>`;
  return { html, alert };
}

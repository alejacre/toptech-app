/**
 * Every 30 minutes: what the newsletter campaign would otherwise leave
 * silent. A broadcast edition that failed (or stalled, which `checkScheduled`
 * turns into failed) is retried automatically up to twice, 20 minutes apart;
 * a scheduled edition 30 minutes past its time, a failed edition, and E03
 * follow-ups that used up their attempts are emailed to the owner on the ops
 * alert path (`resendHealth.sendOpsEmail`), once per new problem.
 */
import { v } from 'convex/values';
import { internalAction, internalMutation, internalQuery } from './_generated/server';
import { internal } from './_generated/api';
import type { Doc, Id } from './_generated/dataModel';
import { isProductionDeployment, runtimeEnv } from './lib/email/env';
import { splitKeyEditions } from './lib/campaignAudience';
import { sendOpsEmail } from './resendHealth';

export const OVERDUE_MS = 30 * 60 * 1000;
export const RETRY_AFTER_MS = 20 * 60 * 1000;
export const MAX_AUTO_RETRIES = 2;
/** Only a send that first started this recently is retried: an old failure is never resent on its own. */
export const RETRY_WINDOW_MS = 12 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const SCAN = 200;

type EditionProblem = {
  id: Id<'newsletterEditions'>;
  title: string;
  kind: 'failed' | 'overdue' | 'waiting';
  sendError: string | null;
  autoRetries: number;
  retry: boolean;
};

/** Internal: the problems right now, and which failed editions are due an automatic retry. */
export const scan = internalQuery({
  args: { now: v.number() },
  handler: async (
    ctx,
    { now },
  ): Promise<{
    editions: EditionProblem[];
    e03Exhausted: number;
    failedDeliveries: number;
    inactiveRunsUnnotified: number;
  }> => {
    const editions: EditionProblem[] = [];
    const failed = await ctx.db
      .query('newsletterEditions')
      .withIndex('by_status', (q) => q.eq('status', 'failed'))
      .take(SCAN);
    for (const e of failed) {
      if (e.automation || e.abandonedAt !== undefined) continue;
      const autoRetries = e.autoRetries ?? 0;
      // A rest failed by its arms is never claimed (no `firstClaimedAt`): its scheduled time counts instead.
      const startedAt = e.firstClaimedAt ?? e.scheduledFor;
      const recent = startedAt !== undefined && now - startedAt < RETRY_WINDOW_MS;
      // The rest of an A/B test waits for its arms without spending its retries.
      const split = e.audience?.split;
      if (split?.arm === 'rest') {
        const armsPending = (await splitKeyEditions(ctx.db, split.key)).some(
          (o) =>
            o._id !== e._id && o.audience?.split?.arm !== 'rest' && o.abandonedAt === undefined && o.status !== 'sent',
        );
        if (armsPending) {
          editions.push({
            id: e._id,
            title: e.title,
            kind: 'waiting',
            sendError: e.sendError ?? null,
            autoRetries,
            retry: false,
          });
          continue;
        }
      }
      editions.push({
        id: e._id,
        title: e.title,
        kind: 'failed',
        sendError: e.sendError ?? null,
        autoRetries,
        retry: recent && autoRetries < MAX_AUTO_RETRIES && now - e.updatedAt >= RETRY_AFTER_MS,
      });
    }
    const scheduled = await ctx.db
      .query('newsletterEditions')
      .withIndex('by_status', (q) => q.eq('status', 'scheduled'))
      .take(SCAN);
    for (const e of scheduled) {
      if (e.scheduledFor === undefined || now - e.scheduledFor < OVERDUE_MS) continue;
      editions.push({
        id: e._id,
        title: e.title,
        kind: 'overdue',
        sendError: e.sendError ?? null,
        autoRetries: e.autoRetries ?? 0,
        retry: false,
      });
    }
    // E03 slots that used every attempt without a delivery or a decided skip.
    const slots = await ctx.db
      .query('newsletterUnsubscribeTokens')
      .withIndex('by_automation_email', (q) => q.eq('automation', 'diagnosticFollowUp'))
      .take(2000);
    const e03Exhausted = slots.filter(
      (s: Doc<'newsletterUnsubscribeTokens'>) =>
        (s.followUpAttempts ?? 0) >= 3 &&
        s.deliveredAt === undefined &&
        s.skippedAt === undefined &&
        // An attempt still in flight is not exhausted yet.
        !(s.followUpLeaseUntil !== undefined && s.followUpLeaseUntil > now),
    ).length;
    // Resend accepted, then reported it could not deliver (`email.failed`), in the last 24 h.
    const events = await ctx.db
      .query('newsletterWebhookEvents')
      .withIndex('by_receivedAt', (q) => q.gt('receivedAt', now - DAY_MS))
      .take(5000);
    const failedDeliveries = events.filter((ev) => ev.type === 'email.failed').length;
    // A scheduled inactive run whose outcome email never went out (its watchdog retried once).
    const runs = await ctx.db.query('scheduledInactiveRuns').take(SCAN);
    const inactiveRunsUnnotified = runs.filter(
      (r) => r.notified === false && r.status !== 'cancelled' && r.status !== 'pending' && r.status !== 'running',
    ).length;
    return { editions, e03Exhausted, failedDeliveries, inactiveRunsUnnotified };
  },
});

/** Internal: count an automatic retry, only while the edition is still failed with that count. */
export const noteRetry = internalMutation({
  args: { id: v.id('newsletterEditions'), autoRetries: v.number() },
  handler: async (ctx, { id, autoRetries }) => {
    const e = await ctx.db.get(id);
    if (!e || e.status !== 'failed' || (e.autoRetries ?? 0) !== autoRetries) return false;
    await ctx.db.patch(id, { autoRetries: autoRetries + 1 });
    return true;
  },
});

/** Internal: the problem keys not emailed yet; stores the current set (a fixed problem drops out). */
export const newKeys = internalQuery({
  args: { keys: v.array(v.string()) },
  handler: async (ctx, { keys }) => {
    const row = await ctx.db
      .query('opsAlerts')
      .withIndex('by_key', (q) => q.eq('key', 'campaignWatch'))
      .first();
    const known = new Set(row?.alertedKeys ?? []);
    const fresh = keys.filter((k) => !known.has(k));
    return { fresh, rowId: row?._id ?? null };
  },
});

/** Internal: after the email went out, remember exactly the current problems. */
export const remember = internalMutation({
  args: { keys: v.array(v.string()) },
  handler: async (ctx, { keys }) => {
    const row = await ctx.db
      .query('opsAlerts')
      .withIndex('by_key', (q) => q.eq('key', 'campaignWatch'))
      .first();
    if (row) await ctx.db.patch(row._id, { alertedKeys: keys, updatedAt: Date.now() });
    else await ctx.db.insert('opsAlerts', { key: 'campaignWatch', alertedKeys: keys, updatedAt: Date.now() });
  },
});

type Extra = { e03Exhausted: number; failedDeliveries: number; inactiveRunsUnnotified: number };

export function problemKeys(editions: EditionProblem[], extra: Extra): string[] {
  const keys = editions.map((e) =>
    e.kind === 'failed'
      ? `failed:${e.id}:${e.autoRetries >= MAX_AUTO_RETRIES ? 'final' : e.autoRetries}`
      : `${e.kind}:${e.id}`,
  );
  if (extra.e03Exhausted > 0) keys.push(`e03exhausted:${extra.e03Exhausted}`);
  if (extra.failedDeliveries > 0) keys.push(`deliveryFailed:${extra.failedDeliveries}`);
  if (extra.inactiveRunsUnnotified > 0) keys.push(`inactiveRunUnnotified:${extra.inactiveRunsUnnotified}`);
  return keys;
}

function failedLine(e: EditionProblem, retried: string[]): string {
  const cause = e.sendError ? ` (${e.sendError.slice(0, 160)})` : '';
  let next: string;
  if (retried.includes(e.id))
    next = `Reintentándola ahora (intento automático ${e.autoRetries + 1} de ${MAX_AUTO_RETRIES}).`;
  else if (e.autoRetries >= MAX_AUTO_RETRIES)
    next = 'Ya se reintentó 2 veces: hay que reenviarla a mano (newsletterEditions:sendNow).';
  else
    next = `Se reintentará sola en unos minutos si falló en las últimas 12 h (llevan ${e.autoRetries} de ${MAX_AUTO_RETRIES}); si no, reenvíala a mano.`;
  return `- «${e.title}»: falló${cause}. ${next}`;
}

export function watchMessage(editions: EditionProblem[], extra: Extra, retried: string[]) {
  const lines = editions.map((e) => {
    if (e.kind === 'overdue') return `- «${e.title}»: programada y sin salir 30 min después de su hora.`;
    if (e.kind === 'waiting')
      return `- «${e.title}»: espera a que salgan sus brazos A/B; saldrá sola cuando estén enviados.`;
    return failedLine(e, retried);
  });
  if (extra.e03Exhausted > 0)
    lines.push(`- E03: ${extra.e03Exhausted} envío(s) agotaron sus 3 intentos sin entregarse.`);
  if (extra.failedDeliveries > 0) {
    lines.push(
      `- Resend no pudo entregar ${extra.failedDeliveries} email(s) en las últimas 24 h (email.failed); no se reenvían solos.`,
    );
  }
  if (extra.inactiveRunsUnnotified > 0) {
    lines.push('- La regla de inactivos programada terminó y su aviso no llegó a salir: mira scheduledInactiveRuns.');
  }
  return {
    subject: '[TOPTECH] Problema con la campaña de emails',
    text:
      `La comprobación de la campaña ha encontrado:\n\n${lines.join('\n')}\n\n` +
      'Quien ya recibió una edición no la recibe dos veces al reintentarla. Este aviso solo se repite si cambia algo.',
  };
}

/** Internal (cron, every 30 min): retry failed editions, then email any new problem. */
export const check = internalAction({
  args: {},
  handler: async (ctx): Promise<{ problems: number; retried: number; notified: boolean }> => {
    if (!isProductionDeployment(runtimeEnv()) && runtimeEnv().CAMPAIGN_WATCH_ENABLED !== 'true') {
      return { problems: 0, retried: 0, notified: false };
    }
    const now = Date.now();
    const { editions, ...extra } = await ctx.runQuery(internal.campaignWatch.scan, { now });
    const retried: string[] = [];
    for (const e of editions) {
      if (!e.retry) continue;
      const counted = await ctx.runMutation(internal.campaignWatch.noteRetry, { id: e.id, autoRetries: e.autoRetries });
      if (!counted) continue;
      // Same path as the admin retry (sendNow): resumes with whoever did not get it.
      await ctx.scheduler.runAfter(0, internal.newsletterEditions.sendEdition, { editionId: e.id });
      retried.push(e.id);
    }
    const keys = problemKeys(editions, extra);
    const { fresh } = await ctx.runQuery(internal.campaignWatch.newKeys, { keys });
    if (fresh.length === 0) {
      // Problems fixed since: forget them, so a recurrence alerts again.
      await ctx.runMutation(internal.campaignWatch.remember, { keys });
      return { problems: keys.length, retried: retried.length, notified: false };
    }
    const notified = await sendOpsEmail(runtimeEnv(), watchMessage(editions, extra, retried));
    if (notified) await ctx.runMutation(internal.campaignWatch.remember, { keys });
    return { problems: keys.length, retried: retried.length, notified };
  },
});

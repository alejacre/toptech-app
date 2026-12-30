/**
 * Hourly check that this deployment can still send email through Resend.
 * A send key that Resend no longer accepts (revoked, deleted, mistyped) fails
 * every email silently, including the error digest, so the alert goes out on
 * a separate path: its own key (`RESEND_ALERT_API_KEY`) from another verified
 * domain (`RESEND_ALERT_FROM`) to `RESEND_ALERT_TO`. One alert when it breaks
 * (again every 6 h while it stays broken) and one when it recovers.
 * Production only, unless `RESEND_HEALTH_ENABLED=true`.
 */
import { v } from 'convex/values';
import { internalAction, internalMutation } from './_generated/server';
import { internal } from './_generated/api';
import { isProductionDeployment, runtimeEnv, type EmailEnv } from './lib/email/env';

export type KeyStatus = 'ok' | 'invalid' | 'missing' | 'unreachable';
const keyStatusValidator = v.union(
  v.literal('ok'),
  v.literal('invalid'),
  v.literal('missing'),
  v.literal('unreachable'),
);

const RESEND_API = 'https://api.resend.com';
const TIMEOUT_MS = 15_000;
/** Resend's own answers for a key it does not accept; any other 4xx is treated as an outage. */
const KEY_REJECTED = new Set(['validation_error', 'invalid_api_key', 'missing_api_key']);
/** Network or Resend outages in a row before they count as broken (a blip is not an alert). */
export const UNREACHABLE_BEFORE_ALERT = 3;
export const REALERT_MS = 6 * 60 * 60 * 1000;

/**
 * What Resend says of the key. A full-access key reads `/domains` (200); a
 * send-only key is refused there with `restricted_api_key`, which proves it
 * is valid. Resend's own auth errors mean the key does not work; anything else
 * (a 5xx, a proxy page, a timeout) counts as unreachable. `ok` proves only that
 * Resend accepts the key, not that the domain or account can deliver.
 */
export async function probeSendKey(key: string | undefined): Promise<KeyStatus> {
  if (!key || !key.trim()) return 'missing';
  let response: Response;
  try {
    response = await fetch(`${RESEND_API}/domains`, {
      headers: { Authorization: `Bearer ${key.trim()}`, 'User-Agent': 'toptech-resend-health' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return 'unreachable';
  }
  if (response.ok) return 'ok';
  const body = (await response.json().catch(() => ({}))) as { name?: unknown };
  if (body.name === 'restricted_api_key') return 'ok';
  if ([400, 401, 403].includes(response.status) && typeof body.name === 'string' && KEY_REJECTED.has(body.name)) {
    return 'invalid';
  }
  return 'unreachable';
}

/** Store this run's result; says whether to send the broken or the recovered alert. */
export const record = internalMutation({
  args: { status: keyStatusValidator, now: v.number() },
  handler: async (ctx, { status, now }): Promise<{ notify: 'broken' | 'recovered' | null; since: number | null }> => {
    const row = await ctx.db
      .query('opsHealth')
      .withIndex('by_key', (q) => q.eq('key', 'resendSendKey'))
      .first();
    const unreachableRuns = status === 'unreachable' ? (row?.unreachableRuns ?? 0) + 1 : 0;
    const broken = status === 'invalid' || status === 'missing' || unreachableRuns >= UNREACHABLE_BEFORE_ALERT;
    // The outage start survives blips and is kept for the recovery email (markAlerted clears it).
    const failingSince =
      status !== 'ok' ? (row?.failingSince ?? now) : row?.alertedAt !== undefined ? row.failingSince : undefined;
    let notify: 'broken' | 'recovered' | null = null;
    if (broken && (row?.alertedAt === undefined || now - row.alertedAt >= REALERT_MS)) notify = 'broken';
    if (!broken && status === 'ok' && row?.alertedAt !== undefined) notify = 'recovered';
    const fields = {
      status,
      unreachableRuns,
      failingSince,
      // A recovery clears the alert mark once its email is out (markAlerted).
      alertedAt: row?.alertedAt,
      checkedAt: now,
    };
    if (row) await ctx.db.patch(row._id, fields);
    else await ctx.db.insert('opsHealth', { key: 'resendSendKey', ...fields });
    return { notify, since: failingSince ?? null };
  },
});

/** After an alert email went out: a broken one is remembered (re-sent every 6 h), a recovery clears it. */
export const markAlerted = internalMutation({
  args: { kind: v.union(v.literal('broken'), v.literal('recovered')), now: v.number() },
  handler: async (ctx, { kind, now }) => {
    const row = await ctx.db
      .query('opsHealth')
      .withIndex('by_key', (q) => q.eq('key', 'resendSendKey'))
      .first();
    if (!row) return;
    await ctx.db.patch(
      row._id,
      kind === 'broken' ? { alertedAt: now } : { alertedAt: undefined, failingSince: undefined },
    );
  },
});

const STATUS_TEXT: Record<KeyStatus, string> = {
  ok: 'funciona',
  invalid: 'Resend rechaza la clave (revocada, borrada o mal copiada)',
  missing: 'la variable RESEND_API_KEY está vacía',
  unreachable: 'Resend no responde desde hace varias comprobaciones',
};

export function alertMessage(
  kind: 'broken' | 'recovered',
  status: KeyStatus,
  since: number | null,
  deployment: string,
) {
  const sinceText = since ? new Date(since).toLocaleString('es-ES', { timeZone: 'Europe/Madrid' }) : 'ahora';
  if (kind === 'recovered') {
    return {
      subject: '[TOPTECH] Los emails vuelven a salir',
      text: `La clave de Resend de ${deployment} vuelve a funcionar. Fallaba desde ${sinceText} (hora de Madrid).`,
    };
  }
  return {
    subject: '[TOPTECH] No sale ningún email: falla la clave de Resend',
    text:
      `En ${deployment}, ${STATUS_TEXT[status]}. Desde ${sinceText} (hora de Madrid) no sale ningún email: ` +
      'campañas, verificaciones, recordatorios y el informe diario de errores.\n\n' +
      'Qué hacer: crear una clave de envío en resend.com/api-keys y ponerla con ' +
      '`bunx convex env set RESEND_API_KEY ...` en el deployment. Este aviso se repite cada 6 horas mientras siga fallando.',
  };
}

/** An operational email to the owner on the alert path (own key and domain); false when it could not go. */
export async function sendOpsEmail(env: EmailEnv, message: { subject: string; text: string }): Promise<boolean> {
  const key = env.RESEND_ALERT_API_KEY?.trim();
  const from = env.RESEND_ALERT_FROM?.trim();
  const to = env.RESEND_ALERT_TO?.trim();
  if (!key || !from || !to) {
    console.error('[resendHealth] alert not sent: RESEND_ALERT_API_KEY, RESEND_ALERT_FROM or RESEND_ALERT_TO unset');
    return false;
  }
  try {
    const response = await fetch(`${RESEND_API}/emails`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
        'User-Agent': 'toptech-resend-health',
      },
      body: JSON.stringify({ from, to: [to], subject: message.subject, text: message.text }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) console.error(`[resendHealth] alert refused by Resend (${response.status})`);
    return response.ok;
  } catch {
    console.error('[resendHealth] alert not sent: Resend unreachable');
    return false;
  }
}

/** Internal (cron, hourly): check the send key and email the alert when it breaks or recovers. */
export const check = internalAction({
  args: {},
  handler: async (ctx): Promise<{ status: KeyStatus | 'skipped'; notified: 'broken' | 'recovered' | null }> => {
    const env = runtimeEnv();
    if (!isProductionDeployment(env) && env.RESEND_HEALTH_ENABLED !== 'true')
      return { status: 'skipped', notified: null };
    const status = await probeSendKey(env.RESEND_API_KEY);
    const now = Date.now();
    const { notify, since } = await ctx.runMutation(internal.resendHealth.record, { status, now });
    if (status !== 'ok') console.error(`[resendHealth] send key status: ${status}`);
    if (!notify) return { status, notified: null };
    const deployment = isProductionDeployment(env) ? 'PROD (www.toptech.es)' : 'DEV';
    const sent = await sendOpsEmail(env, alertMessage(notify, status, since, deployment));
    if (sent) await ctx.runMutation(internal.resendHealth.markAlerted, { kind: notify, now });
    return { status, notified: sent ? notify : null };
  },
});

/** Internal (run by hand after a deploy): prove the ops alert path end to end with one real email. */
export const sendTestAlert = internalAction({
  args: {},
  handler: async (): Promise<{ sent: boolean }> => ({
    sent: await sendOpsEmail(runtimeEnv(), {
      subject: '[TOPTECH] Prueba del canal de avisos',
      text: 'Prueba enviada desde Convex: así te llegan los avisos de la campaña y de la clave de Resend. No hace falta hacer nada.',
    }),
  }),
});

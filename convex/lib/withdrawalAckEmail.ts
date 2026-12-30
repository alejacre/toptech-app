import { EMAIL_COLORS, EMAIL_FONTS } from '../../src/emails/constants';
import { DATA_CONTROLLER } from '../../src/lib/constants/legal';
import { isProductionDeployment } from './email/env';
import { escapeHtml } from './html';
import { PURCHASE_PLAN_NAMES } from './purchaseConfirmationEmail';
import { toPurchaseConfirmationLocale, type PurchaseConfirmationLocale } from './validators';
import { REFUND_AFTER_NOTICE_MS, type WithdrawalPlanCode } from './withdrawal';

/**
 * Acknowledgement of a withdrawal on a durable medium (Directive 2011/83/EU
 * art. 11a, TRLGDCU art. 106): the plan, when we received the request and
 * what happens next. Sent by `withdrawalEmails.sendAck`.
 */

type Copy = {
  subject: (plan: string) => string;
  greeting: (name?: string) => string;
  intro: string;
  plan: string;
  requestedAt: string;
  nextHeading: string;
  refund: string;
  /** No plan on sale includes sessions (coaching ended 24/11/2026): everything back. */
  fullRefund: string;
  /** Older purchases that included coaching, with sessions already held: the old rule. */
  heldSessionsRefund: string;
  access: string;
  renewal: string;
  contact: (email: string) => string;
  provider: string;
};

const COPY: Record<PurchaseConfirmationLocale, Copy> = {
  es: {
    subject: (plan) => `Hemos recibido tu desistimiento: ${plan}`,
    greeting: (name) => (name ? `Hola, ${name}:` : 'Hola:'),
    intro: 'Hemos recibido tu solicitud de desistimiento. Guarda este correo como justificante.',
    plan: 'Plan',
    requestedAt: 'Recibida el',
    nextHeading: 'Qué pasa ahora',
    refund:
      'Te devolvemos el dinero sin demoras y, como máximo, en 14 días desde hoy, por el mismo medio de pago que usaste.',
    fullRefund: 'Te devolvemos todo lo que pagaste.',
    heldSessionsRefund:
      'Como ya hiciste sesiones de las que incluía tu plan, te devolvemos el importe menos 120 € por cada sesión realizada.',
    access: 'Cuando hagamos la devolución, el plan dejará de estar activo.',
    renewal: 'Tu plan no se renovará.',
    contact: (email) => `Si tienes cualquier duda, responde a este correo o escríbenos a ${email}.`,
    provider: 'Presta el servicio',
  },
  en: {
    subject: (plan) => `We have received your withdrawal: ${plan}`,
    greeting: (name) => (name ? `Hi ${name},` : 'Hi,'),
    intro: 'We have received your request to withdraw from the contract. Keep this email as proof.',
    plan: 'Plan',
    requestedAt: 'Received on',
    nextHeading: 'What happens now',
    refund:
      'We refund you without undue delay and at the latest within 14 days from today, using the same payment method you used.',
    fullRefund: 'We refund everything you paid.',
    heldSessionsRefund:
      'As you already had sessions your plan included, we refund the amount minus €120 for each session held.',
    access: 'Once we make the refund, the plan will no longer be active.',
    renewal: 'Your plan will not renew.',
    contact: (email) => `If you have any questions, reply to this email or write to ${email}.`,
    provider: 'Service provided by',
  },
  fr: {
    subject: (plan) => `Nous avons reçu ta rétractation : ${plan}`,
    greeting: (name) => (name ? `Bonjour ${name},` : 'Bonjour,'),
    intro: 'Nous avons reçu ta demande de rétractation. Garde cet email comme justificatif.',
    plan: 'Plan',
    requestedAt: 'Reçue le',
    nextHeading: 'Et maintenant',
    refund:
      "On te rembourse sans retard excessif et au plus tard 14 jours après aujourd'hui, avec le même moyen de paiement que celui utilisé.",
    fullRefund: 'On te rembourse tout ce que tu as payé.',
    heldSessionsRefund:
      'Comme tu as déjà fait des séances incluses dans ton plan, on te rembourse le montant moins 120 € par séance réalisée.',
    access: 'Une fois le remboursement fait, le plan ne sera plus actif.',
    renewal: 'Ton plan ne sera pas renouvelé.',
    contact: (email) => `Pour toute question, réponds à cet email ou écris-nous à ${email}.`,
    provider: 'Service fourni par',
  },
  it: {
    subject: (plan) => `Abbiamo ricevuto il tuo recesso: ${plan}`,
    greeting: (name) => (name ? `Ciao ${name},` : 'Ciao,'),
    intro: 'Abbiamo ricevuto la tua richiesta di recesso. Conserva questa email come ricevuta.',
    plan: 'Piano',
    requestedAt: 'Ricevuta il',
    nextHeading: 'Cosa succede ora',
    refund:
      'Ti rimborsiamo senza indebito ritardo e al più tardi entro 14 giorni da oggi, con lo stesso mezzo di pagamento che hai usato.',
    fullRefund: 'Ti rimborsiamo tutto quello che hai pagato.',
    heldSessionsRefund:
      'Poiché hai già fatto sessioni incluse nel tuo piano, ti rimborsiamo l’importo meno 120 € per ogni sessione svolta.',
    access: 'Una volta effettuato il rimborso, il piano non sarà più attivo.',
    renewal: 'Il tuo piano non si rinnoverà.',
    contact: (email) => `Per qualsiasi dubbio, rispondi a questa email o scrivici a ${email}.`,
    provider: 'Servizio prestato da',
  },
};

function formatDateTime(ts: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Madrid' }).format(
    ts,
  );
}

function formatDate(ts: number, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'Europe/Madrid' }).format(ts);
}

export interface WithdrawalAckEmailInput {
  locale: string;
  planCode: WithdrawalPlanCode;
  /** The account's name, read when the email is sent. */
  name?: string;
  requestedAt: number;
  /** Sessions already held under a purchase that included coaching (`heldSessionsOf`); 0 otherwise. */
  sessionsHeld?: number;
  appUrl: string;
}

export function buildWithdrawalAckEmail(input: WithdrawalAckEmailInput): {
  subject: string;
  html: string;
  text: string;
} {
  const locale = toPurchaseConfirmationLocale(input.locale);
  const c = COPY[locale];
  const plan = PURCHASE_PLAN_NAMES[locale][input.planCode];
  const order: [string, string][] = [
    [c.plan, plan],
    [c.requestedAt, `${formatDateTime(input.requestedAt, locale)} (Europe/Madrid)`],
  ];
  const next = [
    c.refund,
    (input.sessionsHeld ?? 0) > 0 ? c.heldSessionsRefund : c.fullRefund,
    input.planCode === 'followup_monthly_1999' ? c.renewal : c.access,
    c.contact(DATA_CONTROLLER.contactEmail),
  ];
  const provider = `${c.provider}: ${DATA_CONTROLLER.controllerName}, ${DATA_CONTROLLER.controllerAddress}, ${DATA_CONTROLLER.contactEmail}`;
  const greeting = c.greeting(input.name);
  const homeUrl = input.appUrl.replace(/\/+$/, '');

  const text = [
    greeting,
    c.intro,
    order.map(([label, value]) => `${label}: ${value}`).join('\n'),
    c.nextHeading,
    ...next,
    provider,
    homeUrl,
  ].join('\n\n');

  const paragraph = (value: string) =>
    `<p style="margin:0 0 12px;font-size:15px;line-height:1.6;">${escapeHtml(value)}</p>`;
  const orderRows = order
    .map(
      ([label, value]) =>
        `<tr><td style="padding:4px 12px 4px 0;font-size:14px;color:${EMAIL_COLORS.muted};vertical-align:top;">${escapeHtml(label)}</td><td style="padding:4px 0;font-size:14px;">${escapeHtml(value)}</td></tr>`,
    )
    .join('');

  // A complete document with no leading whitespace: filters score malformed HTML.
  const html = `<!doctype html>
      <html lang="${locale}">
        <head>
          <meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1">
          <title>${escapeHtml(c.subject(plan))}</title>
          <meta name="color-scheme" content="light">
          <meta name="supported-color-schemes" content="light">
        </head>
        <body style="margin:0;padding:0;background:${EMAIL_COLORS.background};font-family:${EMAIL_FONTS.body};color:${EMAIL_COLORS.text};">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:${EMAIL_COLORS.background};">
            <tr>
              <td align="center" style="padding:32px 16px;">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;">
                  <tr>
                    <td align="center" style="padding-bottom:24px;font-size:26px;font-weight:700;">TŌPTĒCH</td>
                  </tr>
                  <tr>
                    <td style="background:${EMAIL_COLORS.card};border:1px solid ${EMAIL_COLORS.border};border-radius:16px;padding:32px;">
                      ${paragraph(greeting)}
                      ${paragraph(c.intro)}
                      <table role="presentation" cellspacing="0" cellpadding="0" style="margin:0 0 8px;">${orderRows}</table>
                      <h2 style="margin:24px 0 12px;font-size:18px;line-height:1.3;">${escapeHtml(c.nextHeading)}</h2>
                      ${next.map(paragraph).join('\n')}
                    </td>
                  </tr>
                  <tr>
                    <td align="center" style="padding-top:20px;font-size:12px;line-height:1.5;color:${EMAIL_COLORS.muted};">${escapeHtml(provider)}</td>
                  </tr>
                </table>
              </td>
            </tr>
          </table>
        </body>
      </html>`;

  return { subject: c.subject(plan), html, text };
}

/** The admin's notice of a new in-app withdrawal (Spanish only: the team reads it). */
export function buildWithdrawalAdminNotice(input: {
  planCode: WithdrawalPlanCode;
  userEmail?: string;
  userName?: string;
  requestedAt: number;
  appUrl: string;
}): { subject: string; text: string; html: string } {
  const plan = PURCHASE_PLAN_NAMES.es[input.planCode];
  const who = [input.userName, input.userEmail].filter(Boolean).join(', ') || 'cuenta sin email';
  const adminUrl = `${input.appUrl.replace(/\/+$/, '')}/admin/users`;
  const lines = [
    `${who} ha desistido del ${plan} desde la app.`,
    `Recibido: ${formatDateTime(input.requestedAt, 'es')} (Europe/Madrid).`,
    `Devuelve el dinero antes del ${formatDate(input.requestedAt + REFUND_AFTER_NOTICE_MS, 'es')}: Usuarios, ficha de la cuenta, «Cancelar y reembolsar». La app sugiere el importe: todo lo pagado (menos 120 € por sesión hecha, solo en compras antiguas con coaching).`,
    adminUrl,
  ];
  return {
    subject: `Desistimiento recibido: ${plan}`,
    text: lines.join('\n\n'),
    html: lines.map((line) => `<p>${escapeHtml(line)}</p>`).join(''),
  };
}

/**
 * Who hears about a new withdrawal: on production the address the terms
 * give for withdrawals (where email notices arrive too); elsewhere only an
 * explicit `WITHDRAWAL_NOTIFY_TO`, else nobody (the request is in the admin panel).
 */
export function withdrawalAdminRecipient(env: Record<string, string | undefined>): string | null {
  const configured = env.WITHDRAWAL_NOTIFY_TO?.trim().toLowerCase();
  if (configured) return configured;
  return isProductionDeployment(env) ? DATA_CONTROLLER.contactEmail : null;
}

/** Kill switch for the withdrawal emails: on unless `WITHDRAWAL_EMAILS_ENABLED` is exactly `false`. */
export function canSendWithdrawalEmail(env: Record<string, string | undefined>): boolean {
  return env.WITHDRAWAL_EMAILS_ENABLED !== 'false';
}

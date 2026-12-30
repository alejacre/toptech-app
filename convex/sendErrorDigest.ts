'use node';

import { internalAction } from './_generated/server';
import { internal } from './_generated/api';
import { escapeHtml } from './lib/html';
import { errorDigestDelivery } from './lib/errorDigestGate';
import { renderAiSpendDigest, spendAlertThresholds } from './lib/aiSpend';
import { utcDay } from './lib/utils';
import { DAY_MS } from './lib/time';
import { featureLabel } from './lib/features';
import { describeDelivery, sendEmail } from './lib/email/delivery';
import { appUrl, resendApiKey, runtimeEnv, TEAM_FROM_EMAIL } from './lib/email/env';

/** Error-log areas that are not tools; the tools are named by the feature catalogue. */
const AREA_LABELS: Record<string, string> = {
  jobTracker: 'Job Tracker',
  global: 'Global',
  dashboard: 'Dashboard',
  profile: 'Profile',
  auth: 'Auth',
  admin: 'Admin',
  contact: 'Contact',
  cookies: 'Cookies',
  privacy: 'Privacy',
  terms: 'Terms',
  unsubscribe: 'Unsubscribe',
  enterprise: 'Enterprise',
  onboarding: 'Onboarding',
  pricing: 'Pricing',
  resources: 'Resources',
};

export const sendDigest = internalAction({
  args: {},
  handler: async (ctx) => {
    // The digest runs at 08:00 UTC, so yesterday is the last complete ledger day.
    const spendDay = utcDay(Date.now() - DAY_MS);
    const env = runtimeEnv();
    const thresholds = spendAlertThresholds(env);
    const [data, billingIntegrity, aiSpend] = await Promise.all([
      ctx.runQuery(internal.errorLogs.getDigestData),
      ctx.runQuery(internal.billing.getIntegrityDigestData),
      ctx.runQuery(internal.aiSpend.getDigestData, { day: spendDay, userThresholdUsd: thresholds.userDailyUsd }),
    ]);
    const spendSection = renderAiSpendDigest(spendDay, aiSpend, thresholds);

    const apiKey = resendApiKey(env);
    if (!apiKey) {
      console.error('RESEND_API_KEY not set, skipping error digest');
      return;
    }

    const delivery = errorDigestDelivery(env);
    if (!delivery.send) {
      console.log('Error digest skipped: non-production deployment without ERROR_DIGEST_TO');
      return;
    }
    const recipients =
      delivery.recipients === 'admins' ? await ctx.runQuery(internal.users.getAdminEmails, {}) : delivery.recipients;
    if (recipients.length === 0) {
      console.error('No error digest recipients (no admins, ERROR_DIGEST_TO unset), skipping');
      return;
    }

    // A partial read (flood of reports) shows as a lower bound.
    const total = data.truncated ? `${data.total}+` : `${data.total}`;
    const rows = Object.entries(data.byFeature)
      .sort(([, a], [, b]) => b.count - a.count)
      .map(([feature, { count, samples }]) => {
        // `feature` comes from a public route: look up own keys only, and escape the label.
        const label =
          featureLabel(feature) ??
          (Object.prototype.hasOwnProperty.call(AREA_LABELS, feature) ? AREA_LABELS[feature] : feature);
        const sampleHtml = samples
          .map((s) => `<li style="color:#666;font-size:12px;margin:2px 0">${escapeHtml(s)}</li>`)
          .join('');
        return `<tr>
          <td style="padding:8px 12px;border-bottom:1px solid #eee;font-weight:600">${escapeHtml(label)}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #eee;text-align:center">${count}</td>
          <td style="padding:8px 12px;border-bottom:1px solid #eee"><ul style="margin:0;padding-left:16px">${sampleHtml}</ul></td>
        </tr>`;
      })
      .join('');

    const tableHtml =
      data.total > 0
        ? `<table style="width:100%;border-collapse:collapse;margin:16px 0">
          <thead>
            <tr style="background:#f5f5f5">
              <th style="padding:8px 12px;text-align:left;font-size:13px">Feature</th>
              <th style="padding:8px 12px;text-align:center;font-size:13px">Count</th>
              <th style="padding:8px 12px;text-align:left;font-size:13px">Samples</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>`
        : `<p style="color:#16a34a;font-size:16px;margin:24px 0">Sin errores en las ultimas 24h</p>`;

    const billingHtml =
      billingIntegrity.total > 0
        ? `<div style="margin-top:24px;padding:16px;border:1px solid #f59e0b;border-radius:8px;background:#fffbeb">
            <h3 style="margin:0 0 8px;color:#92400e">Alertas de integridad de facturación</h3>
            <p style="margin:0 0 8px;color:#78350f;font-size:13px">
              ${billingIntegrity.overlaps} acceso(s) superpuesto(s),
              ${billingIntegrity.duplicateVoucherUsers} usuario(s) con multiples vouchers y
              ${billingIntegrity.preventedLast24h} duplicado(s) bloqueado(s) en 24h.
            </p>
            <ul style="margin:0;padding-left:18px;color:#78350f;font-size:12px">
              ${billingIntegrity.samples.map((sample) => `<li>${escapeHtml(sample)}</li>`).join('')}
            </ul>
          </div>`
        : `<p style="color:#16a34a;font-size:14px;margin:24px 0">Sin alertas de integridad de facturación</p>`;

    const html = `
      <div style="font-family:system-ui,sans-serif;max-width:600px;margin:0 auto">
        <h2 style="color:#1a1a1a;margin-bottom:4px">TOPTECH Digest</h2>
        <p style="color:#666;font-size:14px;margin-top:0">${total} error(es) nuevos en las ultimas 24h</p>
        ${tableHtml}
        ${billingHtml}
        ${spendSection.html}
        <p style="margin-top:16px">
          <a href="${appUrl(env)}/admin/reports" style="color:#0891b2;text-decoration:none;font-weight:600">
            Abrir los reportes
          </a>
        </p>
      </div>
    `;

    const result = await sendEmail({
      apiKey,
      message: {
        from: TEAM_FROM_EMAIL,
        to: recipients,
        subject: `${delivery.subjectPrefix} ${spendSection.alert ? 'ALERTA gasto IA, ' : ''}${total} error(es), ${billingIntegrity.total} alerta(s) de facturacion`,
        html,
      },
    });
    if (result.status !== 'sent') console.error(describeDelivery('Error digest', result));
  },
});

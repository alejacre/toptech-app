'use node';

import { v } from 'convex/values';
import { internalAction } from './_generated/server';
import { internal } from './_generated/api';
import type { Doc } from './_generated/dataModel';
import { canSendCareerDiagnosticEmail, renderCareerDiagnosticEmail } from './lib/careerDiagnostic';
import { describeDelivery } from './lib/email/delivery';
import { appUrl, LAURA_FROM_EMAIL, resendApiKey, runtimeEnv } from './lib/email/env';
import { sendEmail } from './lib/email/resend';

/**
 * The lead's report email, scheduled by `careerDiagnosticLeads.submit`.
 * Gated by `canSendCareerDiagnosticEmail` (off unless
 * CAREER_DIAGNOSTIC_EMAILS_ENABLED is `true`). Failures are logged without
 * the address and never retried: the visitor already saw the result. A
 * `skipped` or `failed` report frees the daily slot (`releaseReportSlot`).
 */
export const sendReport = internalAction({
  args: { leadId: v.id('careerDiagnosticLeads') },
  handler: async (ctx, { leadId }): Promise<{ status: SendStatus }> => {
    const lead = await ctx.runQuery(internal.careerDiagnosticLeads.getForReport, { leadId });
    if (!lead) return { status: 'skipped' };
    const status = await deliverReport(lead);
    if (status === 'skipped' || status === 'failed') {
      await ctx.runMutation(internal.careerDiagnosticLeads.releaseReportSlot, { leadId });
    }
    return { status };
  },
});

/**
 * `failed`: refused before Resend accepted it, so it did not go out.
 * `unconfirmed`: it may have gone out (no answer, a server error, the client threw).
 */
type SendStatus = 'sent' | 'skipped' | 'failed' | 'unconfirmed';

async function deliverReport(lead: Doc<'careerDiagnosticLeads'>): Promise<SendStatus> {
  if (!canSendCareerDiagnosticEmail(lead.email, runtimeEnv())) return 'skipped';
  const email = renderCareerDiagnosticEmail({
    locale: lead.locale,
    segment: lead.segment,
    answers: lead.answers,
    secondBrake: lead.secondBrake,
    salaryGap: lead.salaryGap,
    origin: lead.origin,
    appUrl: appUrl(),
  });
  const result = await sendEmail({
    apiKey: resendApiKey(),
    message: { from: LAURA_FROM_EMAIL, to: lead.email, subject: email.subject, html: email.html, text: email.text },
    idempotencyKey: `career-diagnostic-${lead._id}`,
  });
  if (result.status === 'sent') return 'sent';
  console.error(describeDelivery(`Career diagnostic email for ${lead._id}`, result));
  return result.status;
}

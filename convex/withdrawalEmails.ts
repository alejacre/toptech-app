'use node';

import type { FunctionReturnType } from 'convex/server';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction } from './_generated/server';
import { DATA_CONTROLLER } from '../src/lib/constants/legal';
import { describeDelivery } from './lib/email/delivery';
import { appUrl, TRANSACTIONAL_FROM_EMAIL, resendApiKey, runtimeEnv } from './lib/email/env';
import { sendEmail } from './lib/email/resend';
import { outcomeOf, retryDelayAfter, runTransactionalSend, type Outcome } from './lib/email/transactional';
import {
  buildWithdrawalAckEmail,
  buildWithdrawalAdminNotice,
  canSendWithdrawalEmail,
  withdrawalAdminRecipient,
} from './lib/withdrawalAckEmail';

type Claim = NonNullable<FunctionReturnType<typeof internal.withdrawals.claimAck>>;

async function deliverAck(requestId: string, claim: Claim): Promise<Outcome> {
  const env = runtimeEnv();
  if (!canSendWithdrawalEmail(env)) return { status: 'skipped', retryable: false };
  if (!claim.email) return { status: 'failed', retryable: false, reason: 'the account has no email address' };

  const email = buildWithdrawalAckEmail({ ...claim, appUrl: appUrl(env) });
  const result = await sendEmail({
    apiKey: resendApiKey(env),
    message: {
      from: TRANSACTIONAL_FROM_EMAIL,
      // A reply about the withdrawal must reach the address the terms give for it.
      replyTo: DATA_CONTROLLER.contactEmail,
      to: claim.email,
      subject: email.subject,
      html: email.html,
      text: email.text,
    },
    idempotencyKey: `withdrawal-ack:${requestId}`,
  });
  return outcomeOf(result);
}

/**
 * The withdrawal acknowledgement on a durable medium, scheduled by
 * `withdrawals.requestWithdrawal`, delivered as every transactional email
 * (`runTransactionalSend`). Never throws; logs carry the request id only.
 */
export const sendAck = internalAction({
  args: { requestId: v.id('withdrawalRequests') },
  handler: async (ctx, { requestId }): Promise<{ status: string }> => {
    const result = await runTransactionalSend({
      label: `Withdrawal ack for ${requestId}`,
      claim: () => ctx.runMutation(internal.withdrawals.claimAck, { requestId }),
      deliver: (claim) => deliverAck(requestId, claim),
      record: (attempt, outcome) =>
        ctx.runMutation(internal.withdrawals.recordAck, {
          requestId,
          attempt,
          status: outcome.status,
          retryable: outcome.retryable,
          ...(outcome.status === 'sent' && { providerId: outcome.providerId }),
        }),
      retryLater: (delayMs) => ctx.scheduler.runAfter(delayMs, internal.withdrawalEmails.sendAck, { requestId }),
    });
    return { status: result.status };
  },
});

/**
 * Tells the admin a withdrawal arrived in the app (`withdrawalAdminRecipient`:
 * admin@toptech.es on production, `WITHDRAWAL_NOTIFY_TO` elsewhere). Either way
 * the request shows in the admin panel and the Usuarios badge. A transient
 * failure retries with the transactional backoff (`attempt` counts them; the
 * idempotency key keeps a retry from sending twice).
 */
export const notifyAdmin = internalAction({
  args: { requestId: v.id('withdrawalRequests'), attempt: v.optional(v.number()) },
  handler: async (ctx, { requestId, attempt = 1 }): Promise<{ sent: number }> => {
    const env = runtimeEnv();
    const to = withdrawalAdminRecipient(env);
    const apiKey = resendApiKey(env);
    if (!to || !apiKey || !canSendWithdrawalEmail(env)) {
      console.log('[withdrawals] admin notice: recorded in admin only');
      return { sent: 0 };
    }
    const context = await ctx.runQuery(internal.withdrawals.adminNoticeContext, { requestId });
    if (!context) return { sent: 0 };
    const notice = buildWithdrawalAdminNotice({ ...context, appUrl: appUrl(env) });
    const result = await sendEmail({
      apiKey,
      message: { from: TRANSACTIONAL_FROM_EMAIL, to, subject: notice.subject, html: notice.html, text: notice.text },
      idempotencyKey: `withdrawal-admin:${requestId}`,
    });
    if (result.status !== 'sent') {
      console.error(describeDelivery(`[withdrawals] admin notice for ${requestId} (attempt ${attempt})`, result));
      const outcome = outcomeOf(result);
      const delayMs = outcome.retryable ? retryDelayAfter(attempt) : null;
      if (delayMs !== null) {
        await ctx.scheduler.runAfter(delayMs, internal.withdrawalEmails.notifyAdmin, {
          requestId,
          attempt: attempt + 1,
        });
      }
      return { sent: 0 };
    }
    await ctx.runMutation(internal.withdrawals.markAdminNotified, { requestId, at: Date.now() });
    return { sent: 1 };
  },
});

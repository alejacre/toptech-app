'use node';

import type { FunctionReturnType } from 'convex/server';
import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction } from './_generated/server';
import { DATA_CONTROLLER } from '../src/lib/constants/legal';
import { appUrl, TRANSACTIONAL_FROM_EMAIL, resendApiKey, runtimeEnv } from './lib/email/env';
import { sendEmail } from './lib/email/resend';
import { outcomeOf, runTransactionalSend, type Outcome, type SendResult } from './lib/email/transactional';
import { buildPurchaseConfirmationEmail, canSendPurchaseConfirmationEmail } from './lib/purchaseConfirmationEmail';

/**
 * The purchase confirmation on a durable medium (TRLGDCU art. 98.7),
 * scheduled per checkout session by `schedulePurchaseConfirmationOnce`. The
 * address and name come from the account at send time. Never throws; logs
 * carry the session id only.
 */
export const send = internalAction({
  args: { stripeCheckoutSessionId: v.string() },
  handler: async (ctx, { stripeCheckoutSessionId }): Promise<SendResult> =>
    runTransactionalSend({
      label: `Purchase confirmation email for ${stripeCheckoutSessionId}`,
      claim: () => ctx.runMutation(internal.purchaseConfirmations.claimDelivery, { stripeCheckoutSessionId }),
      deliver: (claim) => deliver(stripeCheckoutSessionId, claim),
      record: (attempt, outcome) =>
        ctx.runMutation(internal.purchaseConfirmations.recordDelivery, {
          stripeCheckoutSessionId,
          attempt,
          status: outcome.status,
          retryable: outcome.retryable,
          ...(outcome.status === 'sent' && { providerId: outcome.providerId }),
        }),
      retryLater: (delayMs) =>
        ctx.scheduler.runAfter(delayMs, internal.purchaseConfirmationEmails.send, { stripeCheckoutSessionId }),
    }),
});

type Claim = NonNullable<FunctionReturnType<typeof internal.purchaseConfirmations.claimDelivery>>;

async function deliver(stripeCheckoutSessionId: string, claim: Claim): Promise<Outcome> {
  const env = runtimeEnv();
  if (!canSendPurchaseConfirmationEmail(env)) return { status: 'skipped', retryable: false };
  if (!claim.email) return { status: 'failed', retryable: false, reason: 'the account has no email address' };

  const email = buildPurchaseConfirmationEmail({
    locale: claim.locale,
    planCode: claim.planCode,
    name: claim.name,
    amountTotal: claim.amountTotal,
    currency: claim.currency,
    paidAt: claim.paidAt,
    immediateStartRequested: claim.immediateStartRequested,
    contractVersion: claim.contractVersion,
    appUrl: appUrl(env),
  });
  const result = await sendEmail({
    apiKey: resendApiKey(env),
    message: {
      from: TRANSACTIONAL_FROM_EMAIL,
      // The email tells the buyer to write to this address to cancel: a reply must reach it.
      replyTo: DATA_CONTROLLER.contactEmail,
      to: claim.email,
      subject: email.subject,
      html: email.html,
      text: email.text,
    },
    idempotencyKey: `purchase-confirmation:${stripeCheckoutSessionId}`,
  });
  return outcomeOf(result);
}

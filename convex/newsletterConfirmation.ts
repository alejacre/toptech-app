'use node';

import { v } from 'convex/values';
import { internalAction } from './_generated/server';
import { describeDelivery } from './lib/email/delivery';
import { appUrl, NEWSLETTER_FROM_EMAIL, resendApiKey } from './lib/email/env';
import { sendEmail } from './lib/email/resend';
import {
  buildNewsletterConfirmationEmail,
  newsletterConfirmPath,
  toNewsletterLocale,
} from './lib/newsletterConfirmationEmail';

/**
 * Double opt-in email. Scheduled by `newsletter.subscribe`; the token is
 * single-use and expires in 48h. Failures are logged, never retried
 * automatically: the user can simply submit the form again.
 */
export const sendConfirmation = internalAction({
  args: { email: v.string(), token: v.string(), locale: v.string() },
  handler: async (_ctx, args): Promise<{ status: 'sent' | 'failed' }> => {
    const locale = toNewsletterLocale(args.locale);
    const email = buildNewsletterConfirmationEmail({
      locale,
      confirmUrl: `${appUrl()}${newsletterConfirmPath(locale, args.token)}`,
    });
    const result = await sendEmail({
      apiKey: resendApiKey(),
      message: {
        from: NEWSLETTER_FROM_EMAIL,
        to: args.email,
        subject: email.subject,
        html: email.html,
        text: email.text,
      },
      idempotencyKey: `newsletter-confirm-${args.token}`,
    });
    if (result.status === 'sent') return { status: 'sent' };
    console.error(describeDelivery('Newsletter confirmation email', result));
    return { status: 'failed' };
  },
});

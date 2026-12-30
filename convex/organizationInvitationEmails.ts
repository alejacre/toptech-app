'use node';

import { v } from 'convex/values';
import { internal } from './_generated/api';
import { internalAction } from './_generated/server';
import { describeDelivery } from './lib/email/delivery';
import { appUrl, TRANSACTIONAL_FROM_EMAIL, resendApiKey } from './lib/email/env';
import { sendEmail } from './lib/email/resend';
import {
  buildOrganizationInvitationEmail,
  getOrganizationInvitationIdempotencyKey,
  getOrganizationInvitationPath,
} from './lib/organizationInvitationEmail';

/**
 * One invitation email attempt, claimed and recorded by
 * `organizationMemberships`. Anything but `sent` is recorded as `failed`; the
 * admin resends from the panel (a new attempt, a new idempotency key).
 */
export const sendInvitation = internalAction({
  args: {
    membershipId: v.id('organizationMemberships'),
    invitedAt: v.number(),
    attempt: v.number(),
  },
  handler: async (ctx, args): Promise<{ status: 'sent' | 'failed' | 'skipped'; providerId?: string }> => {
    const payload = await ctx.runMutation(internal.organizationMemberships.claimInvitationEmailDelivery, args);
    if (!payload) return { status: 'skipped' };

    const email = buildOrganizationInvitationEmail({
      organizationName: payload.organizationName,
      recipientEmail: payload.email,
      role: payload.role,
      expiresAt: payload.expiresAt,
      invitationUrl: `${appUrl()}${getOrganizationInvitationPath(payload.role)}`,
    });
    const result = await sendEmail({
      apiKey: resendApiKey(),
      message: {
        from: TRANSACTIONAL_FROM_EMAIL,
        to: payload.email,
        subject: email.subject,
        html: email.html,
        text: email.text,
      },
      idempotencyKey: getOrganizationInvitationIdempotencyKey(args),
    });

    const record = { ...args, claimToken: payload.claimToken };
    if (result.status === 'sent') {
      await ctx.runMutation(internal.organizationMemberships.recordInvitationEmailDelivery, {
        ...record,
        status: 'sent',
        providerId: result.providerId,
      });
      return { status: 'sent', providerId: result.providerId };
    }
    await ctx.runMutation(internal.organizationMemberships.recordInvitationEmailDelivery, {
      ...record,
      status: 'failed',
    });
    console.error(describeDelivery('Organization invitation email', result));
    return { status: 'failed' };
  },
});

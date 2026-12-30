import type { Id } from '../_generated/dataModel';
import type { QueryCtx } from '../_generated/server';
import { emailLocale } from './jobSearchEmailTemplates';
import { normalizeEmail } from './utils';

/**
 * Who a job-search email can go to. Shared by the reminder candidates
 * (jobSearchReminders.ts) and the home notice (`jobSearch.getReminderSettings`),
 * so the notice never promises an email the senders would skip.
 */
export interface Recipient {
  userId: Id<'users'>;
  email: string;
  name: string;
  locale: 'es' | 'en' | 'fr' | 'it';
}

/**
 * Who a reminder for this user goes to, and whether the address is
 * suppressed: Resend reported it as bouncing, suppressed or marked as spam,
 * on the subscriber row (`deliverySuppressedAt`, lib/deliveryEvents.ts) or on
 * a reminder to this account (`remindersSuppressedAt`). The reminders switch
 * never lifts a suppression; an admin does (`newsletterCampaign.liftSuppression`,
 * after the user writes to admin@), and a renewed newsletter opt-in lifts a
 * bounce (lib/jobSearchOptOut.ts). `recipient` is null when the user has no
 * verified, non-anonymous email, turned reminders off, unsubscribed from the
 * newsletter, or the address is suppressed. The send gate (flag + allowlist)
 * is applied by the senders.
 */
export async function reminderAddressStatus(
  ctx: Pick<QueryCtx, 'db'>,
  userId: Id<'users'>,
): Promise<{ recipient: Recipient | null; addressSuppressed: boolean }> {
  return status(ctx, userId, false);
}

/** The recipient of a reminder for this user, or null (`reminderAddressStatus`). */
export async function reminderRecipient(ctx: Pick<QueryCtx, 'db'>, userId: Id<'users'>): Promise<Recipient | null> {
  return (await status(ctx, userId, true)).recipient;
}

/** `stopAtOptOut`: the senders' scans skip the subscriber read for users who turned reminders off. */
async function status(
  ctx: Pick<QueryCtx, 'db'>,
  userId: Id<'users'>,
  stopAtOptOut: boolean,
): Promise<{ recipient: Recipient | null; addressSuppressed: boolean }> {
  const user = await ctx.db.get(userId);
  const email = user?.email && normalizeEmail(user.email);
  if (!user || !email || user.isAnonymous) return { recipient: null, addressSuppressed: false };
  const prefs = await ctx.db
    .query('jobSearchPreferences')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .first();
  const optedOut = prefs?.remindersOptOut === true;
  if (optedOut && stopAtOptOut) return { recipient: null, addressSuppressed: false };
  const subscriber = await ctx.db
    .query('newsletterSubscribers')
    .withIndex('by_email', (q) => q.eq('email', email))
    .first();
  // A suppression recorded for another address (the account changed email since) does not block this one.
  const accountSuppressed =
    prefs?.remindersSuppressedAt !== undefined &&
    (prefs.remindersSuppressedEmail === undefined || prefs.remindersSuppressedEmail === email);
  const addressSuppressed = subscriber?.deliverySuppressedAt !== undefined || accountSuppressed;
  if (optedOut || subscriber?.status === 'unsubscribed' || addressSuppressed) {
    return { recipient: null, addressSuppressed };
  }
  return {
    recipient: {
      userId,
      email,
      name: user.name?.trim().split(/\s+/)[0] ?? '',
      locale: emailLocale(subscriber?.locale),
    },
    addressSuppressed,
  };
}

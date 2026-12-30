import type { Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { findUserByEmail } from './userLookup';
import { canonicalEmail, normalizeEmail } from './utils';

/** Why Resend made an address undeliverable for job-search emails (same ranks as the newsletter suppression). */
export type RemindersSuppressionReason = 'bounced' | 'suppressed' | 'complained';

/**
 * Every account with this email. `normalizedEmail` holds the canonical (+tag
 * stripped) address and legacy rows may store `email` mixed-case, so the
 * token's address is matched literally after normalizing both sides, with
 * the shared lookup as fallback unless `exact`.
 */
async function usersWithEmail(
  ctx: Pick<MutationCtx, 'db'>,
  email: string,
  { exact = false }: { exact?: boolean } = {},
): Promise<Doc<'users'>[]> {
  const normalized = normalizeEmail(email);
  const [byCanonical, byEmail] = await Promise.all([
    ctx.db
      .query('users')
      .withIndex('normalizedEmail', (q) => q.eq('normalizedEmail', canonicalEmail(normalized)))
      .take(10),
    ctx.db
      .query('users')
      .withIndex('email', (q) => q.eq('email', normalized))
      .take(10),
  ]);
  const literal = byCanonical.filter((user) => user.email && normalizeEmail(user.email) === normalized);
  const matches = [...literal, ...byEmail];
  // The canonical fallback may reach another inbox (`ana+x@` → `ana@`): fine for an opt-out, never
  // for recording a suppression or lifting one (`exact`).
  if (matches.length === 0 && !exact) {
    const fallback = await findUserByEmail(ctx, normalized);
    if (fallback) matches.push(fallback);
  }
  return [...new Map(matches.map((user) => [user._id, user])).values()];
}

/**
 * Turn job-search reminder emails off for every account with this email (the
 * one-click link), or for `userId` too when the delivery recorded it. With a
 * `suppression`, Resend reported the address as undeliverable or marked as
 * spam: the opt-out is recorded with its reason and the address that failed
 * (`remindersSuppressedAt`, `remindersSuppressedEmail`). Turning reminders
 * back on (`jobSearch.setRemindersOn`) does not lift it; a lift of that
 * address does (`liftJobSearchSuppression`, lib/reminderRecipient.ts).
 */
export async function optOutOfJobSearchReminders(
  ctx: Pick<MutationCtx, 'db'>,
  email: string,
  options: { userId?: Id<'users'>; suppression?: RemindersSuppressionReason } = {},
): Promise<void> {
  const users = await usersWithEmail(ctx, email, { exact: options.suppression !== undefined });
  const userIds = new Set<Id<'users'>>(users.map((user) => user._id));
  // An account deleted since the send gets no preferences row back.
  if (options.userId && (await ctx.db.get(options.userId))) userIds.add(options.userId);
  const now = Date.now();
  const reason = options.suppression;
  for (const userId of userIds) {
    const prefs = await ctx.db
      .query('jobSearchPreferences')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .first();
    if (prefs) {
      await ctx.db.patch(prefs._id, {
        remindersOptOut: true,
        updatedAt: now,
        ...suppressionPatch(prefs, reason, normalizeEmail(email), now),
      });
    } else {
      await ctx.db.insert('jobSearchPreferences', {
        userId,
        dismissedActions: [],
        remindersOptOut: true,
        ...(reason
          ? {
              remindersSuppressedAt: now,
              remindersSuppressedReason: reason,
              remindersSuppressedEmail: normalizeEmail(email),
            }
          : {}),
        createdAt: now,
        updatedAt: now,
      });
    }
  }
}

/** Strength of a delivery suppression, `complained > suppressed > bounced` (also the newsletter's, lib/deliveryEvents.ts). */
export const SUPPRESSION_RANK: Record<RemindersSuppressionReason, number> = {
  bounced: 1,
  suppressed: 2,
  complained: 3,
};

/**
 * The first suppression sets the time and reason; a stronger later one
 * upgrades the reason and keeps the first time; a weaker one changes nothing.
 */
function suppressionPatch(
  prefs: Doc<'jobSearchPreferences'>,
  reason: RemindersSuppressionReason | undefined,
  email: string,
  now: number,
): Partial<Doc<'jobSearchPreferences'>> {
  if (!reason) return {};
  // A first suppression, or one from another address (reminders only go to the current one):
  // the record describes this event.
  if (prefs.remindersSuppressedAt === undefined || prefs.remindersSuppressedEmail !== email) {
    return { remindersSuppressedAt: now, remindersSuppressedReason: reason, remindersSuppressedEmail: email };
  }
  const current = prefs.remindersSuppressedReason ?? 'bounced';
  return SUPPRESSION_RANK[reason] > SUPPRESSION_RANK[current] ? { remindersSuppressedReason: reason } : {};
}

const LIFT_LIMIT = 100;

/**
 * Clear the reminders suppression of the accounts this address speaks for:
 * those whose failing address it was (`remindersSuppressedEmail`) and, for an
 * admin lift, those whose current email it is exactly (a user who changed
 * address writes from the new one). `onlyBouncedBefore`: a renewed newsletter
 * opt-in proves this mailbox works again, so it lifts only a bounce of this
 * address recorded before that proof; without it (admin,
 * `newsletterCampaign.liftSuppression`) any reason goes. The opt-out itself
 * stays: the user turns reminders on. Returns how many accounts changed.
 */
export async function liftJobSearchSuppression(
  ctx: Pick<MutationCtx, 'db'>,
  email: string,
  { onlyBouncedBefore }: { onlyBouncedBefore?: number } = {},
): Promise<number> {
  const normalized = normalizeEmail(email);
  const rows = new Map<Id<'jobSearchPreferences'>, Doc<'jobSearchPreferences'>>();
  const failedHere = await ctx.db
    .query('jobSearchPreferences')
    .withIndex('by_remindersSuppressedEmail', (q) => q.eq('remindersSuppressedEmail', normalized))
    // One address is one person's accounts (a handful): the cap only bounds a pathological case.
    .take(LIFT_LIMIT);
  for (const row of failedHere) rows.set(row._id, row);
  if (onlyBouncedBefore === undefined) {
    for (const owner of await usersWithEmail(ctx, normalized, { exact: true })) {
      const row = await ctx.db
        .query('jobSearchPreferences')
        .withIndex('by_user', (q) => q.eq('userId', owner._id))
        .first();
      if (row) rows.set(row._id, row);
    }
  }
  let lifted = 0;
  for (const prefs of rows.values()) {
    if (prefs.remindersSuppressedAt === undefined) continue;
    // A row with no reason is a bounce, as everywhere else (SUPPRESSION_RANK).
    const reason = prefs.remindersSuppressedReason ?? 'bounced';
    if (onlyBouncedBefore !== undefined && (reason !== 'bounced' || prefs.remindersSuppressedAt >= onlyBouncedBefore)) {
      continue;
    }
    await ctx.db.patch(prefs._id, {
      remindersSuppressedAt: undefined,
      remindersSuppressedReason: undefined,
      remindersSuppressedEmail: undefined,
      updatedAt: Date.now(),
    });
    lifted++;
  }
  return lifted;
}

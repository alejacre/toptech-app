import { isAppClosed } from '../../src/lib/app-closed/flag';
import { AUTH_ERROR_CODES } from './authErrors';
import { ConvexError } from 'convex/values';
import type { GenericDatabaseReader } from 'convex/server';
import type { DataModel, Doc, Id } from '../_generated/dataModel';
import type { MutationCtx } from '../_generated/server';
import { canonicalEmail, normalizeEmail } from './utils';
import { validateEmail } from './emailValidation';
import { canonicalEmailKeyFor, findUserByEmail, hasExactEmail } from './userLookup';
import { isEmailWhitelisted } from './emailWhitelist';
import { recordFunnelStep } from './funnel';
import { adjustCount } from './tableCounts';
import { countKey } from './tables';

type DbCtx = Pick<MutationCtx, 'db'>;

/** Closed, a taken address answers like a new one, so the error says nothing about who has an account. */
function emailTakenCode(): string {
  return isAppClosed() ? AUTH_ERROR_CODES.signupsClosed : AUTH_ERROR_CODES.emailAlreadyInUse;
}

export interface NewAccountProfile {
  email?: string;
  name?: string;
  image?: string;
  /**
   * True only when inbox ownership is proven: an OAuth provider vouched for the
   * address, or a verification token was consumed. Password sign-ups reach
   * `createOrUpdateUser` BEFORE the OTP, so their email claim is untrusted.
   */
  emailVerified: boolean;
}

/** Hosts that serve each OAuth provider's profile photos. */
const PROVIDER_IMAGE_HOSTS: Record<string, string> = {
  google: 'lh3.googleusercontent.com',
  linkedin: 'media.licdn.com',
};

/**
 * What a provider profile may write onto an existing `users` row: it only
 * fills a missing name or photo, so a name the user edited is never reverted
 * and two linked providers never swap the photo back and forth. The one
 * exception is a photo this same provider issued: it is replaced with the
 * fresh URL, because provider photo URLs (LinkedIn's in particular) expire.
 */
export function profileFillUpdates(
  current: Pick<Doc<'users'>, 'name' | 'image'>,
  profile: Record<string, unknown>,
  providerId?: string,
): { name?: string; image?: string } {
  const updates: { name?: string; image?: string } = {};
  if (typeof profile.name === 'string' && profile.name && !current.name) updates.name = profile.name;
  if (typeof profile.image === 'string' && profile.image && profile.image !== current.image) {
    if (!current.image || isProviderImage(current.image, providerId)) updates.image = profile.image;
  }
  return updates;
}

function isProviderImage(image: string, providerId: string | undefined): boolean {
  const host = providerId ? PROVIDER_IMAGE_HOSTS[providerId] : undefined;
  if (!host) return false;
  try {
    return new URL(image).hostname === host;
  } catch {
    return false;
  }
}

/**
 * Resolve the `users` row for a brand-new auth account (no `existingUserId`):
 * claim a legacy row that shares the inbox, or insert a fresh user.
 *
 * Unverified claims can only take over rows that have never authenticated
 * (legacy imports). A row that already owns an auth account is somebody's live
 * account and an unverified sign-up must not be linked to it, or an attacker
 * could attach a password credential to it and rewrite its profile just by
 * typing the victim's address (or a `+tag` variant of it).
 */
export async function linkOrCreateUserForNewAccount(ctx: DbCtx, profile: NewAccountProfile): Promise<Id<'users'>> {
  const rawEmail = profile.email?.trim() ? profile.email : undefined;
  const email = rawEmail ? normalizeEmail(rawEmail) : undefined;
  const normalized = rawEmail ? canonicalEmail(rawEmail) : undefined;

  if (rawEmail && email && normalized) {
    // Admin whitelist bypasses quality checks (ops may seed intentional aliases)
    if (!(await isEmailWhitelisted(ctx, rawEmail))) {
      const result = validateEmail(rawEmail);
      if (!result.ok) {
        throw new ConvexError({ code: 'EMAIL_REJECTED', reason: result.code });
      }
    }

    const existing = await findUserByEmail(ctx, rawEmail);

    if (existing) {
      if (!profile.emailVerified) {
        const linkedAccount = await ctx.db
          .query('authAccounts')
          .withIndex('userIdAndProvider', (q) => q.eq('userId', existing._id))
          .first();
        if (linkedAccount) {
          throw new ConvexError(emailTakenCode());
        }
        // Legacy claim: keep the row's own data; write nothing from the
        // unverified profile except the canonical keys.
        const claimKeys = { normalizedEmail: normalized, canonicalEmailKey: canonicalEmailKeyFor(existing) };
        if (
          existing.normalizedEmail !== claimKeys.normalizedEmail ||
          existing.canonicalEmailKey !== claimKeys.canonicalEmailKey
        ) {
          await ctx.db.patch(existing._id, claimKeys);
        }
        return existing._id;
      }

      // Verified link path: only the exact inbox (case-insensitive, so
      // mixed-case rows written before normalized indexes still link). A
      // `+tag` alias that `findUserByEmail` resolved through the canonical
      // fallback is refused: sub-addresses are separate inboxes on some
      // providers, so verifying one proves nothing about the
      // account's own address.
      if (!hasExactEmail(existing, rawEmail)) {
        throw new ConvexError(emailTakenCode());
      }
      const updates: Record<string, unknown> = { ...profileFillUpdates(existing, { ...profile }) };
      if (existing.email !== email) {
        updates.email = email;
      }
      if (existing.normalizedEmail !== normalized) {
        updates.normalizedEmail = normalized;
      }
      const canonicalEmailKey = canonicalEmailKeyFor({ email, normalizedEmail: normalized });
      if (existing.canonicalEmailKey !== canonicalEmailKey) {
        updates.canonicalEmailKey = canonicalEmailKey;
      }
      const completesSignup = existing.signupPendingVerification === true;
      if (completesSignup) {
        updates.signupPendingVerification = undefined;
        updates.signupCompletedAt = Date.now();
      }
      if (Object.keys(updates).length > 0) {
        await ctx.db.patch(existing._id, updates);
      }
      if (completesSignup) await recordCompletedSignup(ctx);
      return existing._id;
    }

    // No match — block a different sub-address of the same canonical inbox.
    const canonicalMatch = await ctx.db
      .query('users')
      .withIndex('normalizedEmail', (q) => q.eq('normalizedEmail', normalized))
      .first();
    if (canonicalMatch) {
      throw new ConvexError(emailTakenCode());
    }
  }

  // Tools closed: no new people. Linking to an existing row (above) still works.
  if (isAppClosed()) throw new ConvexError(AUTH_ERROR_CODES.signupsClosed);

  const now = Date.now();
  const userId = await ctx.db.insert('users', {
    email: email ?? '',
    normalizedEmail: normalized,
    canonicalEmailKey: canonicalEmailKeyFor({ email, normalizedEmail: normalized }),
    name: profile.name,
    image: profile.image,
    createdAt: now,
    // An unverified (password) sign-up completes when its OTP is consumed.
    ...(profile.emailVerified ? { signupCompletedAt: now } : { signupPendingVerification: true }),
  });
  if (profile.emailVerified) await recordCompletedSignup(ctx);

  return userId;
}

/**
 * Count a completed sign-up: the denormalized `users` count in tableCounts
 * (admin dashboards read it instead of scanning users) and the
 * `signup_completed` funnel step. Runs once per account, when its inbox is
 * verified, so abandoned password sign-ups are not counted.
 */
async function recordCompletedSignup(ctx: DbCtx): Promise<void> {
  await adjustCount(ctx, countKey('users'), 1);
  await recordFunnelStep(ctx, 'signup_completed');
}

/** Called on a verified sign-in to an existing account: completes a pending sign-up once. */
export async function completePendingSignup(ctx: DbCtx, user: Doc<'users'>): Promise<void> {
  if (user.signupPendingVerification !== true) return;
  await ctx.db.patch(user._id, { signupPendingVerification: undefined, signupCompletedAt: Date.now() });
  await recordCompletedSignup(ctx);
}

/**
 * Whether a `users` row is a finished sign-up, for signup statistics: not a
 * password sign-up still waiting for its OTP, and not a row an admin seeded
 * (tester, staff, legacy import) that never signed in. Rows stamped with
 * `signupCompletedAt` need no read; older rows prove it with an auth account.
 */
export async function isCompletedSignup(db: GenericDatabaseReader<DataModel>, user: Doc<'users'>): Promise<boolean> {
  if (user.signupPendingVerification === true) return false;
  if (user.signupCompletedAt !== undefined) return true;
  const account = await db
    .query('authAccounts')
    .withIndex('userIdAndProvider', (q) => q.eq('userId', user._id))
    .first();
  return account !== null;
}

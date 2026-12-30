import type { GenericDatabaseReader } from 'convex/server';
import type { DataModel, Doc } from '../_generated/dataModel';
import { canonicalEmail, normalizeEmail } from './utils';

// Rows written before `canonicalEmailKey` existed are scanned (bounded) until
// `dataMaintenance.backfillCanonicalEmailKeys` fills them. Past the bound,
// fail closed rather than guess.
const UNKEYED_CANONICAL_LOOKUP_MAX_USERS = 5_000;

/** The value of `users.canonicalEmailKey` for a row with these email fields. */
export function canonicalEmailKeyFor(user: { email?: string; normalizedEmail?: string }): string {
  return canonicalEmail(user.email || user.normalizedEmail || '');
}

/** Find an account by exact normalized address, including mixed-case legacy rows. */
export async function findUserByEmail(
  ctx: { db: GenericDatabaseReader<DataModel> },
  email: string,
): Promise<Doc<'users'> | null> {
  const normalized = normalizeEmail(email);
  const exact = await ctx.db
    .query('users')
    .withIndex('email', (q) => q.eq('email', normalized))
    .first();
  if (exact) return exact;

  const canonical = canonicalEmail(normalized);
  const candidates = await ctx.db
    .query('users')
    .withIndex('normalizedEmail', (q) => q.eq('normalizedEmail', canonical))
    .collect();
  const literalMatch = candidates.find(
    (candidate) => candidate.email && normalizeEmail(candidate.email) === normalized,
  );
  if (literalMatch) return literalMatch;

  // Auth treats sub-addresses as one inbox. Reuse that identity only when the
  // canonical index resolves to a single account; ambiguous legacy data must
  // be repaired instead of guessed.
  return candidates.length === 1 ? candidates[0] : null;
}

/**
 * True when the account's own address is exactly `email` (after case/trim
 * normalization). Invitations pre-link only on this, never on a +tag alias:
 * sub-addresses are separate inboxes on some providers.
 */
export function hasExactEmail(user: Pick<Doc<'users'>, 'email'>, email: string): boolean {
  return Boolean(user.email) && normalizeEmail(user.email as string) === normalizeEmail(email);
}

/**
 * Resolve exactly one canonical inbox for admin-created placeholder users.
 *
 * Checks both claims a row can make: its maintained `canonicalEmailKey`
 * (set on collision rows too, which have no normalizedEmail) and its
 * `normalizedEmail`. Rows not yet backfilled are scanned within a bound.
 * Multiple claimants and an incomplete bounded scan are operational states
 * that must be repaired, never guessed through.
 */
/** Thrown when more than one account claims a canonical address (repair, never guess). */
export const CANONICAL_EMAIL_CLAIMED_BY_MULTIPLE_USERS = 'Canonical email is claimed by multiple users';

/**
 * The users rows not yet given a `canonicalEmailKey`, read within the bound.
 * A caller that looks up many addresses in one transaction loads these once
 * and passes them to `findUniqueUserByCanonicalEmail`.
 */
export async function loadUnkeyedUsers(ctx: { db: GenericDatabaseReader<DataModel> }): Promise<Doc<'users'>[]> {
  const unkeyed = await ctx.db
    .query('users')
    .withIndex('by_canonicalEmailKey', (q) => q.eq('canonicalEmailKey', undefined))
    .take(UNKEYED_CANONICAL_LOOKUP_MAX_USERS + 1);
  if (unkeyed.length > UNKEYED_CANONICAL_LOOKUP_MAX_USERS) {
    throw new Error('Canonical user lookup exceeded its safety limit');
  }
  return unkeyed;
}

export async function findUniqueUserByCanonicalEmail(
  ctx: { db: GenericDatabaseReader<DataModel> },
  email: string,
  preloadedUnkeyed?: Doc<'users'>[],
): Promise<Doc<'users'> | null> {
  const canonical = canonicalEmail(email);
  const unkeyed = preloadedUnkeyed ?? (await loadUnkeyedUsers(ctx));

  const keyed = await ctx.db
    .query('users')
    .withIndex('by_canonicalEmailKey', (q) => q.eq('canonicalEmailKey', canonical))
    .take(2);
  const byNormalized = await ctx.db
    .query('users')
    .withIndex('normalizedEmail', (q) => q.eq('normalizedEmail', canonical))
    .take(2);
  const unkeyedMatches = unkeyed.filter((user) => {
    const claims = [user.email, user.normalizedEmail].filter((claim): claim is string => Boolean(claim));
    return claims.some((claim) => canonicalEmail(claim) === canonical);
  });

  const candidates = new Map<string, Doc<'users'>>();
  for (const user of [...keyed, ...byNormalized, ...unkeyedMatches]) candidates.set(user._id, user);
  if (candidates.size > 1) {
    throw new Error(CANONICAL_EMAIL_CLAIMED_BY_MULTIPLE_USERS);
  }

  return [...candidates.values()][0] ?? null;
}

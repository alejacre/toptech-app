import { ConvexError, v } from 'convex/values';
import { internal } from './_generated/api';
import { internalMutation, mutation, query } from './_generated/server';
import type { Doc } from './_generated/dataModel';
import type { MutationCtx, QueryCtx } from './_generated/server';
import { getAuthUserId } from './auth';
import { requireAdmin, requireAuthenticatedUser } from './lib/authHelpers';
import {
  adjustSeats,
  findUserTimedLicense,
  generateTimedLicenseCode,
  isValidTimedLicenseCodeShape,
  normalizeTimedLicenseCode,
  seatsTaken,
  TIMED_LICENSE_DURATION_MS,
  TIMED_LICENSE_MAX_SEATS,
  TIMED_LICENSE_MIN_SEATS,
  timedLicenseState,
} from './lib/timedLicenses';

/** Admin list size: licences are made by hand for talks, a few a month. */
const ADMIN_LIST_LIMIT = 100;

function cleanName(name: string): string {
  const value = name.trim();
  if (value.length < 2 || value.length > 120) {
    throw new ConvexError('Licence name must be between 2 and 120 characters');
  }
  return value;
}

async function findByCode(ctx: QueryCtx | MutationCtx, rawCode: string): Promise<Doc<'timedLicenses'> | null> {
  const code = normalizeTimedLicenseCode(rawCode);
  if (!isValidTimedLicenseCodeShape(code)) return null;
  return ctx.db
    .query('timedLicenses')
    .withIndex('by_code', (q) => q.eq('code', code))
    .first();
}

const phaseValidator = v.union(v.literal('upcoming'), v.literal('active'), v.literal('ended'));

export const create = mutation({
  args: { name: v.string(), startsAt: v.number(), seats: v.number() },
  handler: async (ctx, { name, startsAt, seats }) => {
    const createdBy = await requireAdmin(ctx);
    if (!Number.isInteger(seats) || seats < TIMED_LICENSE_MIN_SEATS || seats > TIMED_LICENSE_MAX_SEATS) {
      throw new ConvexError(
        `Seats must be a whole number from ${TIMED_LICENSE_MIN_SEATS} to ${TIMED_LICENSE_MAX_SEATS}`,
      );
    }
    const now = Date.now();
    const endsAt = startsAt + TIMED_LICENSE_DURATION_MS;
    if (!Number.isFinite(startsAt) || endsAt <= now) {
      throw new ConvexError('This licence would already be over: pick a start less than 2 hours ago or later');
    }
    let code = generateTimedLicenseCode();
    // A clash is astronomically rare (31^10 codes); retry a few times anyway.
    for (let attempt = 0; attempt < 5 && (await findByCode(ctx, code)); attempt++) {
      code = generateTimedLicenseCode();
    }
    const id = await ctx.db.insert('timedLicenses', {
      name: cleanName(name),
      code,
      startsAt,
      endsAt,
      seats,
      createdBy,
      createdAt: now,
      phase: startsAt <= now ? 'active' : 'upcoming',
      redeemed: 0,
    });
    await ctx.db.insert('timedLicenseSeats', { licenseId: id, redeemed: 0 });
    // Queries cache what they read and Date.now() moves on without them: these
    // patches at each boundary make every query that read the licence recompute.
    if (startsAt > now) {
      await ctx.scheduler.runAt(startsAt, internal.timedLicenses.markPhase, { licenseId: id, phase: 'active' });
    }
    await ctx.scheduler.runAt(endsAt, internal.timedLicenses.markPhase, { licenseId: id, phase: 'ended' });
    return { id, code };
  },
});

export const list = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const now = Date.now();
    const licenses = await ctx.db.query('timedLicenses').withIndex('by_startsAt').order('desc').take(ADMIN_LIST_LIMIT);
    return Promise.all(
      licenses.map(async (license) => ({
        _id: license._id,
        name: license.name,
        code: license.code,
        startsAt: license.startsAt,
        endsAt: license.endsAt,
        seats: license.seats,
        redeemed: await seatsTaken(ctx.db, license),
        state: timedLicenseState(license, now),
      })),
    );
  },
});

/** Scheduled at a licence's start and end (see `create`): the write that refreshes cached queries. */
export const markPhase = internalMutation({
  args: { licenseId: v.id('timedLicenses'), phase: phaseValidator },
  handler: async (ctx, { licenseId, phase }) => {
    const license = await ctx.db.get(licenseId);
    if (license) await ctx.db.patch(licenseId, { phase });
  },
});

export const revoke = mutation({
  args: { licenseId: v.id('timedLicenses') },
  handler: async (ctx, { licenseId }) => {
    await requireAdmin(ctx);
    const license = await ctx.db.get(licenseId);
    if (!license) throw new ConvexError('Licence not found');
    if (license.revokedAt === undefined) await ctx.db.patch(licenseId, { revokedAt: Date.now() });
  },
});

export type RedeemPageState = 'invalid' | 'revoked' | 'ended' | 'full' | 'upcoming' | 'active';

/**
 * What the redeem page needs for one code: the licence's name and window and
 * whether the caller already holds a seat. Nothing about other holders.
 */
export const getByCodeForMe = query({
  args: { code: v.string() },
  handler: async (ctx, { code }) => {
    const license = await findByCode(ctx, code);
    if (!license) return { state: 'invalid' as const, alreadyRedeemed: false };
    const now = Date.now();
    const userId = await getAuthUserId(ctx);
    const alreadyRedeemed = userId
      ? (await ctx.db
          .query('timedLicenseRedemptions')
          .withIndex('by_license_user', (q) => q.eq('licenseId', license._id).eq('userId', userId))
          .first()) !== null
      : false;
    let state: Exclude<RedeemPageState, 'invalid'> = timedLicenseState(license, now);
    if (!alreadyRedeemed && (state === 'upcoming' || state === 'active')) {
      if ((await seatsTaken(ctx.db, license)) >= license.seats) state = 'full';
    }
    return {
      state,
      alreadyRedeemed,
      name: license.name,
      startsAt: license.startsAt,
      endsAt: license.endsAt,
    };
  },
});

export const redeem = mutation({
  args: { code: v.string() },
  handler: async (ctx, { code }) => {
    const userId = await requireAuthenticatedUser(ctx);
    const license = await findByCode(ctx, code);
    if (!license) throw new ConvexError('This licence link is not valid');
    const existing = await ctx.db
      .query('timedLicenseRedemptions')
      .withIndex('by_license_user', (q) => q.eq('licenseId', license._id).eq('userId', userId))
      .first();
    const state = timedLicenseState(license, Date.now());
    if (state === 'revoked') throw new ConvexError('This licence has been cancelled');
    if (state === 'ended') throw new ConvexError('This licence has already ended');
    if (existing) return { startsAt: license.startsAt, endsAt: license.endsAt };
    if ((await seatsTaken(ctx.db, license)) >= license.seats) {
      throw new ConvexError('This licence has no seats left');
    }
    await ctx.db.insert('timedLicenseRedemptions', {
      licenseId: license._id,
      userId,
      redeemedAt: Date.now(),
      startsAt: license.startsAt,
      endsAt: license.endsAt,
    });
    await adjustSeats(ctx.db, license, 1);
    return { startsAt: license.startsAt, endsAt: license.endsAt };
  },
});

/** The caller's running licence, else the next one that has not started (for the app shell). */
export const myActiveOrUpcomingLicense = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const held = await findUserTimedLicense(ctx.db, userId, Date.now());
    if (!held) return null;
    return {
      state: held.state,
      name: held.license.name,
      startsAt: held.license.startsAt,
      endsAt: held.license.endsAt,
    };
  },
});

import type { GenericDatabaseReader } from 'convex/server';
import type { DataModel, Doc, Id } from '../_generated/dataModel';
import { VOICE_MIN_CALL_SECONDS } from '../../src/lib/constants/plan-limits';
import {
  isFreeTrialFor,
  loadBillingAccount,
  resolveFeatureLimitWithAdminOverride,
  UNLIMITED_ACCOUNT_WINDOW_MS,
  unlimitedAccountCeiling,
  usageWindowStart,
  type EntitlementResult,
  freeAllowanceExclusions,
  accountFreeAllowanceExclusions,
} from './billingHelpers';
import { isInsideWindows, type PassWindow } from './timedLicenses';
import { isAccountBlocked } from './aiAdmission';

/**
 * Voice interview minutes. The plan tables carry `mockInterview` as MINUTES
 * (Free 3 lifetime over as many calls as it takes, Pro 120 per 3-month plan, Elite 300 per plan, legacy
 * monthly plans 20 per billing month); the usage window comes from the same
 * entitlements every other feature uses. Admins, testers and allowlisted
 * accounts show as unlimited, but their reservations stop at the internal
 * ceiling: three times the Elite minutes in a rolling 30 days.
 */

/** Below this a call is not worth starting (30 s of interview + 60 s wrap-up margin). */
export const VOICE_MIN_RESERVATION_SECONDS = VOICE_MIN_CALL_SECONDS;
/** Extra time past the planned length before the server hangs up. */
const VOICE_GRACE_SECONDS = 120;
/** Margin between the interviewer's "time is over" cue and the server hang-up. */
const VOICE_WRAP_UP_SECONDS = 60;
/** A reservation that never went live is released after this. */
const VOICE_RESERVATION_TTL_MS = 2 * 60 * 1000;
/** A minted call whose browser never confirmed it (no first heartbeat) is hung up after this. */
export const VOICE_CONNECT_TIMEOUT_MS = 15 * 1000;
/** A live call with no heartbeat for this long is closed by the watchdog. */
export const VOICE_HEARTBEAT_TIMEOUT_MS = 60 * 1000;
/** Session creations allowed per user per rolling hour. */
export const VOICE_SESSIONS_PER_HOUR = 8;

type VoiceUsageWindow = EntitlementResult['usageWindow'];

export interface VoiceQuota {
  unlimited: boolean;
  blocked: boolean;
  limitSeconds: number | null;
  usedSeconds: number;
  remainingSeconds: number | null;
  window: VoiceUsageWindow;
  windowStart: number;
  /** The Free trial: its minutes are a one-off taste, so the app shows the upgrade when they run out. */
  trial: boolean;
}

/** Start of the window the plan's minutes apply to. */
export function voiceWindowStart(
  entitlements: Pick<EntitlementResult, 'usageWindow' | 'subscriptionStartAt'>,
  now: number,
): number {
  return usageWindowStart(entitlements.usageWindow, entitlements.subscriptionStartAt, now);
}

/**
 * Seconds one session counts against the quota right now. An open call counts
 * its whole reservation (it may still use it); a settled call counts what it
 * used; a failed mint, or a reservation that never went live, counts nothing.
 */
export function chargedSeconds(
  session: Pick<Doc<'voiceInterviewSessions'>, 'status' | 'reservedSeconds' | 'usedSeconds' | 'createdAt'>,
  now: number,
): number {
  switch (session.status) {
    case 'reserved':
      return now - session.createdAt > VOICE_RESERVATION_TTL_MS ? 0 : session.reservedSeconds;
    case 'live':
      return session.reservedSeconds;
    case 'ended':
      return session.usedSeconds ?? 0;
    case 'failed':
      return 0;
  }
}

/**
 * Seconds charged since `since`. Plan quotas count metered calls only; the
 * unlimited-account ceiling passes `includeUnmetered`, because those accounts'
 * calls are exactly the unmetered ones.
 */
export async function getVoiceUsedSeconds(
  db: GenericDatabaseReader<DataModel>,
  userId: Id<'users'>,
  since: number,
  now: number,
  {
    includeUnmetered = false,
    exclude = [],
  }: {
    includeUnmetered?: boolean;
    /** Time ranges whose calls do not count (talk-pass windows, for the Free allowance). */
    exclude?: ReadonlyArray<{ from: number; to: number }>;
  } = {},
): Promise<number> {
  const sessions = await db
    .query('voiceInterviewSessions')
    .withIndex('by_user_created', (q) => q.eq('userId', userId).gte('createdAt', since))
    .collect();
  return sessions.reduce(
    (sum, session) =>
      sum +
      ((session.metered || includeUnmetered) && !isInsideWindows(session.createdAt, exclude)
        ? chargedSeconds(session, now)
        : 0),
    0,
  );
}

/**
 * Seconds that count against the plan's voice minutes since `since`. On the
 * lifetime Free allowance, calls made while holding a talk pass are left out.
 */
export async function getPlanVoiceUsedSeconds(
  db: GenericDatabaseReader<DataModel>,
  userId: Id<'users'>,
  entitlements: Pick<EntitlementResult, 'usageWindow'>,
  since: number,
  now: number,
  /** `freeAllowanceExclusions` already read for this evaluation; read here when omitted. */
  exclusions?: readonly PassWindow[],
): Promise<number> {
  const exclude =
    entitlements.usageWindow === 'lifetime' ? (exclusions ?? (await freeAllowanceExclusions(db, userId, now))) : [];
  return getVoiceUsedSeconds(db, userId, since, now, { exclude });
}

/** Pure quota math, separated from the reads so it can be unit tested. */
export function computeVoiceQuota(input: {
  unlimited: boolean;
  blocked: boolean;
  limitMinutes: number;
  usedSeconds: number;
  window: VoiceUsageWindow;
  windowStart: number;
  /** Internal ceiling of an unlimited account; bounds `remainingSeconds` without changing `unlimited`. */
  ceilingSeconds?: number;
  trial?: boolean;
}): VoiceQuota {
  const { unlimited, blocked, usedSeconds, window, windowStart, ceilingSeconds } = input;
  if (blocked) {
    return {
      unlimited: false,
      blocked,
      limitSeconds: 0,
      usedSeconds,
      remainingSeconds: 0,
      window,
      windowStart,
      trial: false,
    };
  }
  if (unlimited) {
    return {
      unlimited,
      blocked,
      limitSeconds: null,
      usedSeconds,
      remainingSeconds: ceilingSeconds === undefined ? null : Math.max(0, ceilingSeconds - usedSeconds),
      window: 'unlimited',
      windowStart,
      trial: false,
    };
  }
  const limitSeconds = Math.max(0, Math.round(input.limitMinutes * 60));
  return {
    unlimited,
    blocked,
    limitSeconds,
    usedSeconds,
    remainingSeconds: Math.max(0, limitSeconds - usedSeconds),
    window,
    windowStart,
    trial: input.trial ?? false,
  };
}

export async function resolveVoiceQuota(
  db: GenericDatabaseReader<DataModel>,
  userId: Id<'users'>,
  now = Date.now(),
): Promise<VoiceQuota> {
  const account = await loadBillingAccount(db, userId, now);
  const { userLimits, entitlements, allowlisted } = account;
  const unlimited = entitlements.usageWindow === 'unlimited' || allowlisted;
  const windowStart = unlimited ? now - UNLIMITED_ACCOUNT_WINDOW_MS : voiceWindowStart(entitlements, now);
  const usedSeconds = unlimited
    ? await getVoiceUsedSeconds(db, userId, windowStart, now, { includeUnmetered: true })
    : await getPlanVoiceUsedSeconds(
        db,
        userId,
        entitlements,
        windowStart,
        now,
        await accountFreeAllowanceExclusions(db, userId, account, now),
      );
  const quota = computeVoiceQuota({
    // An admin minute override replaces the trial; unlimited and allowlisted accounts have none.
    trial: isFreeTrialFor('mockInterview', account),
    ...(unlimited && { ceilingSeconds: unlimitedAccountCeiling('mockInterview') * 60 }),
    unlimited,
    blocked: isAccountBlocked(userLimits, { allowlisted }),
    // `userLimits.mockInterviewLimit` (admin override) is read as minutes too.
    limitMinutes: resolveFeatureLimitWithAdminOverride(entitlements, userLimits, 'mockInterview'),
    usedSeconds,
    window: entitlements.usageWindow,
    windowStart,
  });
  return clipToAccessEnd(quota, entitlements, now);
}

/**
 * A timed licence ends at a fixed time: a call cannot run past it, so what is
 * left is also bounded by the seconds until the licence ends.
 */
export function clipToAccessEnd(
  quota: VoiceQuota,
  entitlements: Pick<EntitlementResult, 'planCode' | 'expiresAt'>,
  now: number,
): VoiceQuota {
  // An unlimited account (admin, tester, allowlisted; its ceiling is internal)
  // is never clipped, and neither is a null remainder: only plan seconds are.
  if (quota.unlimited || quota.remainingSeconds === null) return quota;
  const remainingSeconds = clipSecondsToAccessEnd(quota.remainingSeconds, entitlements, now);
  return remainingSeconds === quota.remainingSeconds ? quota : { ...quota, remainingSeconds };
}

/** Seconds left, bounded by the seconds until a timed licence ends (other plans unchanged). */
export function clipSecondsToAccessEnd(
  remainingSeconds: number,
  entitlements: Pick<EntitlementResult, 'planCode' | 'expiresAt'>,
  now: number,
): number {
  if (entitlements.planCode !== 'live_pass' || entitlements.expiresAt === undefined) return remainingSeconds;
  return Math.min(remainingSeconds, Math.max(0, Math.floor((entitlements.expiresAt - now) / 1000)));
}

/**
 * Seconds to reserve for a call of `durationMinutes`: the planned length plus
 * the grace, capped by what is left. Returns 0 when too little is left.
 */
export function reservationSeconds(remainingSeconds: number | null, durationMinutes: number): number {
  const wanted = durationMinutes * 60 + VOICE_GRACE_SECONDS;
  const reserved = remainingSeconds === null ? wanted : Math.min(wanted, Math.floor(remainingSeconds));
  return reserved >= VOICE_MIN_RESERVATION_SECONDS ? reserved : 0;
}

/** When the interviewer is told the time is over (the hang-up comes at the reservation). */
export function plannedSecondsFor(reservedSeconds: number, durationMinutes: number): number {
  return Math.max(30, Math.min(durationMinutes * 60, reservedSeconds - VOICE_WRAP_UP_SECONDS));
}

/**
 * Seconds a call actually used: server clock from mint to hang-up, never more
 * than reserved. The browser's heartbeat plays no part, so a client cannot
 * talk unbilled. A call that never connects is short by construction: the
 * browser ends it when the connection fails, and the server hangs it up after
 * VOICE_CONNECT_TIMEOUT_MS when no first heartbeat came (a closed tab).
 */
export function settledSeconds(
  session: Pick<Doc<'voiceInterviewSessions'>, 'startedAt' | 'createdAt' | 'reservedSeconds'>,
  endAt: number,
): number {
  const start = session.startedAt ?? session.createdAt;
  return Math.max(0, Math.min(session.reservedSeconds, Math.ceil((endAt - start) / 1000)));
}

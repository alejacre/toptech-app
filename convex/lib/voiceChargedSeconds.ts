import type { GenericDatabaseReader } from 'convex/server';
import type { MutationCtx } from '../_generated/server';
import type { DataModel, Doc, Id } from '../_generated/dataModel';
import { adjustCount } from './tableCounts';
import { VOICE_CHARGED_SECONDS, VOICE_CHARGED_SECONDS_SEEDED, countKey } from './tables';
import { chargedSeconds } from './voiceQuota';

/**
 * Each user's lifetime voice seconds, kept in `tableCounts` so a reader never
 * walks the user's calls (their documents carry transcripts). A settled call
 * adds its seconds once and is marked `countedInChargedSeconds`; erasing the
 * account removes them (`decrementCounts`, `deleteUserRow`). Calls settled
 * before the counter existed are added by
 * `dataMaintenance.backfillVoiceChargedSeconds`, which sets the seeded marker
 * when it has seen every call.
 */

/** Open calls read per user on top of the counter; a user has one at a time. */
const OPEN_CALLS_READ = 5;

/** The counter key of one user's settled seconds. */
export function voiceChargedSecondsKey(userId: Id<'users'> | string): string {
  return countKey(VOICE_CHARGED_SECONDS, userId);
}

/** Add a call's settled seconds to its owner's counter, once: the caller marks the row in the same write. */
export async function addSettledSeconds(
  ctx: Pick<MutationCtx, 'db'>,
  userId: Id<'users'>,
  usedSeconds: number,
): Promise<void> {
  await adjustCount(ctx, voiceChargedSecondsKey(userId), usedSeconds);
}

/** Whether the backfill has counted every call settled before the counter existed. */
export async function isVoiceChargedSecondsSeeded(db: GenericDatabaseReader<DataModel>): Promise<boolean> {
  const marker = await db
    .query('tableCounts')
    .withIndex('by_tableName', (q) => q.eq('tableName', VOICE_CHARGED_SECONDS_SEEDED))
    .first();
  return marker !== null;
}

/**
 * Lifetime seconds charged to a user: the settled counter plus what the user's
 * open calls count right now. `isLowerBound` is true while the counter is not
 * seeded (calls settled before it are missing) or when more open calls exist
 * than are read.
 */
export async function lifetimeVoiceSeconds(
  db: GenericDatabaseReader<DataModel>,
  userId: Id<'users'>,
  now: number,
  seeded: boolean,
): Promise<{ seconds: number; isLowerBound: boolean }> {
  const openCalls = (status: Doc<'voiceInterviewSessions'>['status']) =>
    db
      .query('voiceInterviewSessions')
      .withIndex('by_user_status', (q) => q.eq('userId', userId).eq('status', status))
      .take(OPEN_CALLS_READ + 1);
  const [counter, live, reserved] = await Promise.all([
    db
      .query('tableCounts')
      .withIndex('by_tableName', (q) => q.eq('tableName', voiceChargedSecondsKey(userId)))
      .first(),
    openCalls('live'),
    openCalls('reserved'),
  ]);
  const open = [...live.slice(0, OPEN_CALLS_READ), ...reserved.slice(0, OPEN_CALLS_READ)];
  const openSeconds = open.reduce((sum, session) => sum + chargedSeconds(session, now), 0);
  return {
    seconds: (counter?.count ?? 0) + openSeconds,
    isLowerBound: !seeded || live.length > OPEN_CALLS_READ || reserved.length > OPEN_CALLS_READ,
  };
}

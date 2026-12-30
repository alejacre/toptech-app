import type { GenericDatabaseReader, GenericDatabaseWriter } from 'convex/server';
import type { DataModel, Doc, Id } from '../_generated/dataModel';

/**
 * Timed licences ("licencias de 2 h"). An admin creates a licence for a talk
 * with a start time and a number of seats; anyone who redeems its link gets the
 * `live_pass` plan from `startsAt` to `endsAt`, and the free plan outside that
 * window. The window is fixed for everyone: it does not start when a person
 * redeems.
 */
export const TIMED_LICENSE_DURATION_MS = 2 * 60 * 60 * 1000;
export const TIMED_LICENSE_MIN_SEATS = 1;
export const TIMED_LICENSE_MAX_SEATS = 500;
/** Redemptions read per check: a person holds a handful; revoked ones may pile up in front. */
const TIMED_LICENSE_REDEMPTIONS_SCANNED = 50;
/** Ended redemptions read for chains and the Free-allowance exclusion. */
const TIMED_LICENSE_ENDED_REDEMPTIONS_SCANNED = 200;

/** No 0/O, 1/I/L: the code is read out loud in a room and typed from a slide. */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const TIMED_LICENSE_CODE_LENGTH = 10;

export type TimedLicenseState = 'upcoming' | 'active' | 'ended' | 'revoked';

export function generateTimedLicenseCode(): string {
  const bytes = new Uint8Array(TIMED_LICENSE_CODE_LENGTH);
  crypto.getRandomValues(bytes);
  // 256 is not a multiple of 31; the bias is under 1 % per character and the
  // code is a seat link, not a secret (seats and the window bound its value).
  return Array.from(bytes, (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join('');
}

/** Normalise what a person typed or pasted: case and spaces do not matter. */
export function normalizeTimedLicenseCode(code: string): string {
  return code.replace(/[\s-]/g, '').toUpperCase();
}

export function isValidTimedLicenseCodeShape(code: string): boolean {
  if (code.length !== TIMED_LICENSE_CODE_LENGTH) return false;
  for (const char of code) if (!CODE_ALPHABET.includes(char)) return false;
  return true;
}

function seatRow(db: GenericDatabaseReader<DataModel>, licenseId: Id<'timedLicenses'>) {
  return db
    .query('timedLicenseSeats')
    .withIndex('by_license', (q) => q.eq('licenseId', licenseId))
    .first();
}

/** Seats taken of a licence: its seat row, else the count frozen on the licence (made before seat rows). */
export async function seatsTaken(
  db: GenericDatabaseReader<DataModel>,
  license: Pick<Doc<'timedLicenses'>, '_id' | 'redeemed'>,
): Promise<number> {
  return (await seatRow(db, license._id))?.redeemed ?? license.redeemed;
}

/**
 * Take (`delta` 1) or give back (`delta` -1) seats, never below 0. Writes only
 * the seat row, never the licence doc, which every holder's entitlement query
 * reads. A licence made before seat rows gets one, starting from its count.
 */
export async function adjustSeats(
  db: GenericDatabaseWriter<DataModel>,
  license: Pick<Doc<'timedLicenses'>, '_id' | 'redeemed'>,
  delta: number,
): Promise<void> {
  const row = await seatRow(db, license._id);
  if (row) await db.patch(row._id, { redeemed: Math.max(0, row.redeemed + delta) });
  else
    await db.insert('timedLicenseSeats', { licenseId: license._id, redeemed: Math.max(0, license.redeemed + delta) });
}

export function timedLicenseState(
  license: Pick<Doc<'timedLicenses'>, 'startsAt' | 'endsAt' | 'revokedAt'>,
  now: number,
): TimedLicenseState {
  if (license.revokedAt !== undefined) return 'revoked';
  if (now < license.startsAt) return 'upcoming';
  if (now < license.endsAt) return 'active';
  return 'ended';
}

/**
 * The licence a user holds right now (`active`), else the next one that has
 * not started yet (`upcoming`). Revoked and ended licences are ignored.
 *
 * Reads the user's redemptions whose window has not ended, earliest end first:
 * every window is 2 h long, so a running licence always ends before any
 * upcoming one and sits at the front, however many licences the user holds.
 * It then reads each licence doc, so the scheduled phase patch (and a revoke)
 * invalidates any cached query that called this.
 */
export async function findUserTimedLicense(
  db: GenericDatabaseReader<DataModel>,
  userId: Id<'users'>,
  now: number,
): Promise<{ license: Doc<'timedLicenses'>; state: 'active' | 'upcoming' } | null> {
  const redemptions = await db
    .query('timedLicenseRedemptions')
    .withIndex('by_user_endsAt', (q) => q.eq('userId', userId).gt('endsAt', now))
    .take(TIMED_LICENSE_REDEMPTIONS_SCANNED);
  for (const redemption of redemptions) {
    const license = await db.get(redemption.licenseId);
    if (!license) continue;
    const state = timedLicenseState(license, now);
    if (state === 'active' || state === 'upcoming') return { license, state };
  }
  return null;
}

export interface PassWindow {
  from: number;
  to: number;
}

/**
 * Every window in which the user held a licence: its 2 h, cut at a revocation
 * (a licence revoked before it started gives nothing). Reads the licences
 * that have not ended (earliest end first) and the latest ended ones, both
 * bounded, and each licence doc, so the scheduled phase patch and a revoke
 * invalidate any cached query that called this.
 */
export async function heldLicenseWindows(
  db: GenericDatabaseReader<DataModel>,
  userId: Id<'users'>,
  now: number,
): Promise<PassWindow[]> {
  const [current, past] = await Promise.all([
    db
      .query('timedLicenseRedemptions')
      .withIndex('by_user_endsAt', (q) => q.eq('userId', userId).gt('endsAt', now))
      .take(TIMED_LICENSE_REDEMPTIONS_SCANNED),
    db
      .query('timedLicenseRedemptions')
      .withIndex('by_user_endsAt', (q) => q.eq('userId', userId).lte('endsAt', now))
      .order('desc')
      .take(TIMED_LICENSE_ENDED_REDEMPTIONS_SCANNED),
  ]);
  const licenses = await Promise.all([...current, ...past].map((redemption) => db.get(redemption.licenseId)));
  const windows: PassWindow[] = [];
  for (const license of licenses) {
    if (!license) continue;
    const to = Math.min(license.endsAt, license.revokedAt ?? license.endsAt);
    if (to > license.startsAt) windows.push({ from: license.startsAt, to });
  }
  return windows;
}

/** Strictly overlapping windows joined into one (back-to-back talks stay apart), sorted by start. */
export function mergeWindows(windows: readonly PassWindow[]): PassWindow[] {
  const merged: PassWindow[] = [];
  for (const window of [...windows].sort((a, b) => a.from - b.from)) {
    const last = merged[merged.length - 1];
    if (last && window.from < last.to) last.to = Math.max(last.to, window.to);
    else merged.push({ ...window });
  }
  return merged;
}

/**
 * The pass running at `now`: overlapping licences count as one pass, from the
 * earliest start to the latest end of the chain that contains `now`.
 */
export function passChainAt(windows: readonly PassWindow[], now: number): PassWindow | null {
  return mergeWindows(windows).find(({ from, to }) => from <= now && now < to) ?? null;
}

export function isInsideWindows(at: number, windows: ReadonlyArray<PassWindow>): boolean {
  return windows.some(({ from, to }) => at >= from && at < to);
}

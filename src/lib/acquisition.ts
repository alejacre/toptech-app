import {
  bareHost,
  CLICK_ID_TYPES,
  isAttributable,
  normalizeTouch,
  UTM_TOUCH_FIELDS,
  type AcquisitionTouch,
} from '../../convex/lib/acquisition';

/**
 * First-touch campaign attribution in the browser. The touch is read from the
 * landing URL, kept in memory (forwarded through the URL across the OAuth and
 * offer/pricing resume round trips, never to Stripe), written to localStorage
 * only with analytics consent, and sent once to `acquisition.recordFirstTouch`
 * after sign-up.
 */

export const ACQUISITION_STORAGE_KEY = 'toptech-acquisition';
/** localStorage count of failed sends of the stored touch (analytics consent only, like the touch). */
export const ACQUISITION_ATTEMPTS_KEY = 'toptech-acquisition-attempts';
/** Failed sends after which a stored touch is dropped instead of retried on every page load. */
const MAX_TOUCH_SEND_ATTEMPTS = 5;

export interface StoredTouch {
  touch: AcquisitionTouch;
  capturedAt: number;
}

/** Sign-in and checkout round-trips land back here with these as referrer. */
const ROUND_TRIP_HOST_SUFFIXES = ['accounts.google.com', 'convex.site', 'convex.cloud', 'stripe.com'];

/**
 * Appended to every OAuth `redirectTo` (`oauthReturnPath`). Convex Auth's
 * middleware strips its own `code` param before the page loads, so this
 * marker is what tells the tracker the referrer is the sign-in provider.
 */
const AUTH_RETURN_PARAM = 'auth_return';

/** A stored touch older than this is treated as absent, so a new landing replaces it. */
const STORED_TOUCH_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

const UTM_PARAMS = Object.keys(UTM_TOUCH_FIELDS) as (keyof typeof UTM_TOUCH_FIELDS)[];
/** Query params that name a campaign: a URL with any of them already has one. */
const CAMPAIGN_PARAMS: readonly string[] = [...UTM_PARAMS, ...CLICK_ID_TYPES];

function isRoundTripHost(host: string): boolean {
  return ROUND_TRIP_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

/** The UTM labels and click-ID type of a URL, as raw touch fields. */
function campaignFields(url: URL): Record<string, unknown> {
  const fields: Record<string, unknown> = {};
  for (const param of UTM_PARAMS) {
    const value = url.searchParams.get(param);
    if (value) fields[UTM_TOUCH_FIELDS[param]] = value;
  }
  const clickIdType = CLICK_ID_TYPES.find((type) => url.searchParams.has(type));
  if (clickIdType) fields.clickIdType = clickIdType;
  return fields;
}

/**
 * The URL this document loaded with. The tracker hydrates lazily, so by then
 * client navigation may have left the landing page; the navigation entry
 * keeps the original URL.
 */
export function landingHref(): string {
  const [entry] = performance.getEntriesByType('navigation');
  return entry?.name || window.location.href;
}

/** The campaign this page load came from, or null for direct and internal visits. */
export function readTouchFromLocation(href: string, referrer: string, ownHost: string): AcquisitionTouch | null {
  const url = parseUrl(href);
  if (!url) return null;

  let raw: Record<string, unknown> = { landingPath: url.pathname, ...campaignFields(url) };
  const referrerUrl = referrer ? parseUrl(referrer) : null;
  if (referrerUrl) {
    const referrerHost = referrerUrl.hostname;
    if (bareHost(referrerHost) === bareHost(ownHost)) {
      // Internal navigation is no referral, but a full-page tap away from a
      // tagged landing before the tracker loaded leaves the campaign here.
      const fromReferrer = campaignFields(referrerUrl);
      if (Object.keys(raw).length === 1 && Object.keys(fromReferrer).length > 0) {
        raw = { landingPath: referrerUrl.pathname, ...fromReferrer };
      }
    } else if (!url.searchParams.has(AUTH_RETURN_PARAM) && !isRoundTripHost(referrerHost)) {
      // An OAuth return has the provider's page as referrer (LinkedIn's login
      // page is www.linkedin.com, also a real referral source): not a touch.
      raw.referrerHost = referrerHost;
    }
  }

  const touch = normalizeTouch(raw);
  return isAttributable(touch) ? touch : null;
}

/** Removes the OAuth return marker from the address bar, keeping the rest of the URL. */
export function dropAuthReturnParam(): void {
  const url = new URL(window.location.href);
  if (!url.searchParams.has(AUTH_RETURN_PARAM)) return;
  url.searchParams.delete(AUTH_RETURN_PARAM);
  // Next.js syncs its router with native history calls made with `null` state.
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
}

let pendingTouch: StoredTouch | null = null;

/** Remember this page load's campaign in memory; the first one wins. */
export function capturePendingTouch(touch: AcquisitionTouch, capturedAt: number): void {
  pendingTouch ??= { touch, capturedAt };
}

/** The in-memory touch's UTM labels as query params (the offer resume path carries only these). */
export function pendingUtmParams(): [string, string][] {
  const touch = pendingTouch?.touch;
  if (!touch) return [];
  return UTM_PARAMS.flatMap((param): [string, string][] => {
    const value = touch[UTM_TOUCH_FIELDS[param]];
    return value ? [[param, value]] : [];
  });
}

/**
 * Query params that rebuild the in-memory touch after a full-page round trip,
 * which loses memory (an unconsented touch lives nowhere else). The click ID's
 * value is never kept, so its param is forwarded empty.
 */
export function pendingTouchParams(): [string, string][] {
  const clickIdType = pendingTouch?.touch.clickIdType;
  return clickIdType ? [...pendingUtmParams(), [clickIdType, '']] : pendingUtmParams();
}

/**
 * `path` (internal, may carry a query) plus `params` whose keys it does not
 * have yet. Campaign params (`utm_*`, click IDs) go in only when the path
 * names no campaign at all, so two campaigns are never mixed into one touch.
 */
export function withSearchParams(path: string, params: [string, string][]): string {
  const url = new URL(path, 'https://x.invalid');
  const hasCampaign = CAMPAIGN_PARAMS.some((key) => url.searchParams.has(key));
  for (const [key, value] of params) {
    if (url.searchParams.has(key) || (hasCampaign && CAMPAIGN_PARAMS.includes(key))) continue;
    url.searchParams.append(key, value);
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

/** The OAuth `redirectTo`: the destination, the return marker and the in-memory campaign. */
export function oauthReturnPath(path: string): string {
  return withSearchParams(path, [[AUTH_RETURN_PARAM, '1'], ...pendingTouchParams()]);
}

/** The parsed value, or null for corrupt JSON (then handled as an invalid touch). */
function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function parseStoredTouch(value: unknown, now: number): StoredTouch | null {
  if (!value || typeof value !== 'object') return null;
  const { touch, capturedAt } = value as Record<string, unknown>;
  if (!touch || typeof touch !== 'object') return null;
  if (typeof capturedAt !== 'number' || !Number.isFinite(capturedAt)) return null;
  if (now - capturedAt > STORED_TOUCH_MAX_AGE_MS) return null;
  const normalized = normalizeTouch(touch as Record<string, unknown>);
  return isAttributable(normalized) ? { touch: normalized, capturedAt } : null;
}

/** The stored touch, or null. A malformed or 30-day-old value is removed. */
export function readStoredTouch(): StoredTouch | null {
  let stored: string | null;
  try {
    stored = localStorage.getItem(ACQUISITION_STORAGE_KEY);
  } catch {
    // Storage unavailable (private mode): nothing was stored either.
    return null;
  }
  if (!stored) return null;

  const touch = parseStoredTouch(parseJson(stored), Date.now());
  if (!touch) {
    // Expired or invalid: its failed-send count goes with it.
    localStorage.removeItem(ACQUISITION_STORAGE_KEY);
    localStorage.removeItem(ACQUISITION_ATTEMPTS_KEY);
  }
  return touch;
}

/** Persist the in-memory touch. Call only with analytics consent. Never overwrites a valid stored touch. */
export function persistPendingTouch(): void {
  if (!pendingTouch || readStoredTouch()) return;
  try {
    localStorage.setItem(ACQUISITION_STORAGE_KEY, JSON.stringify(pendingTouch));
    // A new touch starts with no failed sends.
    localStorage.removeItem(ACQUISITION_ATTEMPTS_KEY);
  } catch (error) {
    // Storage unavailable (private mode): the touch stays in memory for this page only.
    console.warn('[acquisition] Could not store the first touch:', error);
  }
}

export function clearStoredTouch(): void {
  pendingTouch = null;
  try {
    localStorage.removeItem(ACQUISITION_STORAGE_KEY);
    localStorage.removeItem(ACQUISITION_ATTEMPTS_KEY);
  } catch (error) {
    // Storage unavailable: nothing could have been stored.
    console.warn('[acquisition] Could not clear the first touch:', error);
  }
}

/**
 * Count one failed send of the stored touch. Returns true when it has failed
 * `MAX_TOUCH_SEND_ATTEMPTS` times, so the caller drops it.
 */
export function countFailedSend(): boolean {
  try {
    const previous = Number(localStorage.getItem(ACQUISITION_ATTEMPTS_KEY));
    const attempts = (Number.isSafeInteger(previous) && previous > 0 ? previous : 0) + 1;
    if (attempts >= MAX_TOUCH_SEND_ATTEMPTS) return true;
    localStorage.setItem(ACQUISITION_ATTEMPTS_KEY, String(attempts));
    return false;
  } catch (error) {
    // The count cannot be kept (storage full), so the retry bound cannot be
    // enforced: drop the touch rather than retry it on every load forever.
    console.warn('[acquisition] Could not count a failed send; dropping the touch:', error);
    return true;
  }
}

/**
 * sessionStorage key of the user whose server touch was already forgotten in
 * this browser session (declined analytics). Strictly necessary: it holds a
 * user id, never a touch.
 */
const FORGOTTEN_FOR_SESSION_KEY = 'toptech-acquisition-forgotten';

/**
 * True the first time in this browser session that `userId` needs its server
 * touch forgotten, and marks it done; false afterwards.
 */
export function claimForgetForSession(userId: string): boolean {
  try {
    if (sessionStorage.getItem(FORGOTTEN_FOR_SESSION_KEY) === userId) return false;
    sessionStorage.setItem(FORGOTTEN_FOR_SESSION_KEY, userId);
  } catch (error) {
    // Storage unavailable (private mode): forget on every page load instead.
    console.warn('[acquisition] Could not mark the first touch as forgotten:', error);
  }
  return true;
}

/** Analytics granted: a later withdrawal must forget the touch this consent lets through. */
export function clearForgetForSession(): void {
  try {
    sessionStorage.removeItem(FORGOTTEN_FOR_SESSION_KEY);
  } catch (error) {
    // Storage unavailable: no marker could have been written.
    console.warn('[acquisition] Could not clear the forgotten marker:', error);
  }
}

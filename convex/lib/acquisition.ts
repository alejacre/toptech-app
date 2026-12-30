/**
 * First-touch acquisition: the shape shared by the browser (which reads it
 * from the landing URL) and `convex/acquisition.ts` (which re-normalizes it,
 * because the mutation is public and the client is untrusted). The career
 * diagnostic's origin (`src/lib/career-diagnostic/origin.ts`) uses the same
 * normalizers and UTM map.
 */

import { v } from 'convex/values';

export const CLICK_ID_TYPES = ['gclid', 'fbclid', 'msclkid', 'ttclid', 'li_fat_id'] as const;
export const clickIdTypeValidator = v.union(
  v.literal('gclid'),
  v.literal('fbclid'),
  v.literal('msclkid'),
  v.literal('ttclid'),
  v.literal('li_fat_id'),
);
export type ClickIdType = (typeof CLICK_ID_TYPES)[number];

export interface AcquisitionTouch {
  source?: string;
  medium?: string;
  campaign?: string;
  content?: string;
  term?: string;
  clickIdType?: ClickIdType;
  referrerHost?: string;
  landingPath?: string;
}

const MAX_LABEL_LENGTH = 100;
const MAX_PATH_LENGTH = 200;
const MAX_HOST_LENGTH = 253;
const LABEL_FIELDS = ['source', 'medium', 'campaign', 'content', 'term'] as const;

/** UTM query parameter to first-touch field. */
export const UTM_TOUCH_FIELDS = {
  utm_source: 'source',
  utm_medium: 'medium',
  utm_campaign: 'campaign',
  utm_content: 'content',
  utm_term: 'term',
} as const;

/**
 * Report rows the stats query synthesizes: `(unattributed)`, `(no source)`,
 * `(ad click: x)`, `(referral: x)`. Real labels never start with `(`, so a link cannot pose as one.
 */
export const UNATTRIBUTED_SOURCE = '(unattributed)';
/** A touch that names a medium or campaign but no source, ad click or referrer. */
export const NO_SOURCE = '(no source)';

/**
 * Control and format characters (zero-width, bidi overrides, BOM) are removed
 * before trimming, so an invisible prefix can neither split a label nor hide
 * a leading `(`. The cap counts code points, so a cut never leaves half of a
 * surrogate pair.
 */
export function normalizeLabel(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
  const label = Array.from(cleaned).slice(0, MAX_LABEL_LENGTH).join('').trimEnd();
  if (label.startsWith('(')) return undefined;
  return label || undefined;
}

/** Most signups first, the unattributed row always last (campaign groups and source rows). */
export function compareBySignups(
  a: { source: string; signups: number },
  b: { source: string; signups: number },
): number {
  if ((a.source === UNATTRIBUTED_SOURCE) !== (b.source === UNATTRIBUTED_SOURCE)) {
    return a.source === UNATTRIBUTED_SOURCE ? 1 : -1;
  }
  return b.signups - a.signups;
}

export function normalizeHost(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const host = value.trim().toLowerCase();
  if (!host || host.length > MAX_HOST_LENGTH || !/^[a-z0-9.-]+$/.test(host)) return undefined;
  return host;
}

export function normalizePath(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//')) return undefined;
  const path = value.split(/[?#]/)[0];
  return path.slice(0, MAX_PATH_LENGTH) || undefined;
}

export function bareHost(host: string): string {
  return host.toLowerCase().replace(/^www\./, '');
}

/** The error `recordFirstTouch` throws for a touch it will never accept; the tracker drops it. */
export const INVALID_CAPTURED_AT = 'INVALID_CAPTURED_AT';

/** `(referral: <host>)`, the label of a referring site in reports and the diagnostic funnel. */
export const REFERRAL_LABEL = /^\(referral: (.+)\)$/;

/** Hosts a network sends its traffic from (link shorteners, app ids, redirectors), by the network's own host. */
const REFERRER_HOST_ALIASES: Record<string, string> = {
  'lnkd.in': 'linkedin.com',
  'com.linkedin.android': 'linkedin.com',
  'l.instagram.com': 'instagram.com',
  'l.facebook.com': 'facebook.com',
  'lm.facebook.com': 'facebook.com',
  'm.facebook.com': 'facebook.com',
};

/** google.es, google.co.uk, google.com.mx: Google's country search domains (not google.org or google.dev). */
const GOOGLE_COUNTRY_HOST = /^google\.(?:co\.|com\.)?[a-z]{2}$/;
/** Google search domains with a longer top-level domain (Catalonia). */
const GOOGLE_SEARCH_HOSTS = new Set(['google.cat']);

/**
 * One name per referring network, so the report and the diagnostic funnel
 * show one row for www.linkedin.com, linkedin.com and lnkd.in.
 */
export function canonicalReferrerHost(host: string): string {
  const bare = bareHost(host);
  if (GOOGLE_COUNTRY_HOST.test(bare) || GOOGLE_SEARCH_HOSTS.has(bare)) return 'google.com';
  return REFERRER_HOST_ALIASES[bare] ?? bare;
}

/** Drops unknown keys, caps lengths, lowercases labels. Empty in, empty out. */
export function normalizeTouch(input: Record<string, unknown>): AcquisitionTouch {
  const touch: AcquisitionTouch = {};
  for (const field of LABEL_FIELDS) {
    const label = normalizeLabel(input[field]);
    if (label) touch[field] = label;
  }
  if (CLICK_ID_TYPES.includes(input.clickIdType as ClickIdType)) {
    touch.clickIdType = input.clickIdType as ClickIdType;
  }
  const referrerHost = normalizeHost(input.referrerHost);
  if (referrerHost) touch.referrerHost = referrerHost;
  const landingPath = normalizePath(input.landingPath);
  if (landingPath) touch.landingPath = landingPath;
  return touch;
}

/** A touch from a tagged link: it carries a UTM source, medium or campaign. */
export function isTagged(touch: AcquisitionTouch): boolean {
  return Boolean(touch.source || touch.medium || touch.campaign);
}

/**
 * The report row of a touch: its UTM source, else the ad click it came from,
 * else the referring network, else `(no source)`. `fbclid` alone is not an ad
 * click: Facebook and Instagram add it to every outbound link, paid or not.
 */
export function touchSourceLabel(touch: AcquisitionTouch): string {
  if (touch.source) return touch.source;
  if (touch.clickIdType && touch.clickIdType !== 'fbclid') return `(ad click: ${touch.clickIdType})`;
  if (touch.referrerHost) return `(referral: ${canonicalReferrerHost(touch.referrerHost)})`;
  return NO_SOURCE;
}

/** A touch worth keeping names a campaign, an ad click or an external referrer. */
export function isAttributable(touch: AcquisitionTouch): boolean {
  return Boolean(touch.source || touch.medium || touch.campaign || touch.clickIdType || touch.referrerHost);
}

/**
 * Where a diagnostic lead came from. Read in the browser from the page URL
 * and, when the URL names no campaign, from the stored first touch
 * (`readStoredTouch` in `src/lib/acquisition.ts`, written only with analytics
 * consent). Re-normalized on the server because the client is untrusted. Keep
 * it free of `@/` aliases: Convex imports it.
 */

import {
  bareHost,
  canonicalReferrerHost,
  normalizeHost,
  normalizeLabel,
  normalizePath,
  UTM_TOUCH_FIELDS,
} from '../../../convex/lib/acquisition';

export const UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;
type UtmKey = (typeof UTM_KEYS)[number];

export type DiagnosticOrigin = Partial<Record<UtmKey | 'referrer' | 'landingPath', string>>;

/** Drops unknown keys, caps lengths, lowercases labels. */
export function normalizeOrigin(input: Record<string, unknown>): DiagnosticOrigin {
  const origin: DiagnosticOrigin = {};
  for (const key of UTM_KEYS) {
    const label = normalizeLabel(input[key]);
    if (label) origin[key] = label;
  }
  const referrer = normalizeHost(input.referrer);
  if (referrer) origin.referrer = referrer;
  const landingPath = normalizePath(input.landingPath);
  if (landingPath) origin.landingPath = landingPath;
  return origin;
}

function externalReferrerHost(referrer: string, ownHost: string): string | undefined {
  if (!referrer) return undefined;
  try {
    const host = new URL(referrer).hostname;
    return bareHost(host) === bareHost(ownHost) ? undefined : host;
  } catch {
    return undefined;
  }
}

function originFromStoredTouch(stored: unknown): DiagnosticOrigin | null {
  const touch = (stored as { touch?: unknown } | null)?.touch;
  if (!touch || typeof touch !== 'object') return null;
  const fields = touch as Record<string, unknown>;
  const raw: Record<string, unknown> = { referrer: fields.referrerHost, landingPath: fields.landingPath };
  for (const key of UTM_KEYS) raw[key] = fields[UTM_TOUCH_FIELDS[key]];
  const origin = normalizeOrigin(raw);
  return UTM_KEYS.some((key) => origin[key]) || origin.referrer ? origin : null;
}

/**
 * The origin of this visit. URL campaign parameters win; without them the
 * stored first touch (if any) is used, else just the referrer and path.
 */
export function readDiagnosticOrigin(
  href: string,
  referrer: string,
  ownHost: string,
  storedTouch: unknown,
): DiagnosticOrigin {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return {};
  }
  const raw: Record<string, unknown> = {
    landingPath: url.pathname,
    referrer: externalReferrerHost(referrer, ownHost),
  };
  for (const key of UTM_KEYS) raw[key] = url.searchParams.get(key) ?? undefined;
  const fromUrl = normalizeOrigin(raw);
  if (UTM_KEYS.some((key) => fromUrl[key])) return fromUrl;
  return originFromStoredTouch(storedTouch) ?? fromUrl;
}

/** A locale-less internal path with `base` and the visit's UTM parameters forwarded. */
export function withUtm(path: string, origin: DiagnosticOrigin, base: [string, string][] = []): string {
  const params = new URLSearchParams(base);
  for (const key of UTM_KEYS) {
    const value = origin[key];
    if (value) params.set(key, value);
  }
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

/** Locale-less path of the Pro plan on the pricing page, with the UTM parameters forwarded. */
export function proPlanHref(origin: DiagnosticOrigin): string {
  return withUtm('/pricing', origin, [['plan', 'pro']]);
}

/** The funnel label of a visit with neither a UTM source nor a referrer. */
export const DIRECT_SOURCE = '(direct)';

/**
 * The funnel's traffic source of a (normalized) origin: the UTM source, else
 * the referring network (`canonicalReferrerHost`, as the signup report), else
 * direct. Lead rows, the lead search and the anonymous step counters use the
 * same label so they line up in admin.
 */
export function diagnosticSourceLabel(origin: DiagnosticOrigin): string {
  if (origin.utm_source) return origin.utm_source;
  if (origin.referrer) return `(referral: ${canonicalReferrerHost(origin.referrer)})`;
  return DIRECT_SOURCE;
}

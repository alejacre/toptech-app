/**
 * Shared utility functions for Convex backend.
 */

/**
 * Normalize email for consistent storage and lookup.
 * Always use this when storing or querying emails.
 */
export function normalizeEmail(email: string): string {
  return email.toLowerCase().trim();
}

/**
 * Canonical form for abuse-detection indexing.
 * Strips +tag sub-addressing (Gmail, Outlook, ProtonMail, Yahoo, FastMail all support it).
 * Keeps dots (provider-dependent semantics; false-positive risk too high).
 */
export function canonicalEmail(email: string): string {
  const lower = normalizeEmail(email);
  const [local, domain] = lower.split('@');
  if (!domain) return lower;
  const strippedLocal = local.split('+')[0];
  return `${strippedLocal}@${domain}`;
}

/** The UTC calendar day a timestamp falls in, as the ledger key. */
export function utcDay(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

/** An absolute http(s) URL without embedded credentials. */
export function isHttpUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
}

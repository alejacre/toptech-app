/**
 * Field bounds and the LinkedIn URL rule of a diagnostic lead, enforced by
 * the API route and again by `convex/careerDiagnosticLeads.ts`. Keep it free
 * of `@/` aliases: Convex imports it.
 */

/** Steps the funnel beacon reports (`/api/career-diagnostic/funnel`). */
export const DIAGNOSTIC_FUNNEL_STEPS = ['started', 'completed'] as const;
export type DiagnosticFunnelStep = (typeof DIAGNOSTIC_FUNNEL_STEPS)[number];

export const CAREER_DIAGNOSTIC_LIMITS = {
  name: 100,
  email: 254,
  linkedinUrl: 300,
  originValue: 300,
  adminNotes: 2000,
  freeText: 280,
} as const;

/**
 * An https URL on linkedin.com (or a subdomain such as es.linkedin.com),
 * without credentials, query or fragment; null for anything else. The
 * scheme may be omitted, as people often paste `linkedin.com/in/...`.
 */
export function normalizeLinkedInUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > CAREER_DIAGNOSTIC_LIMITS.linkedinUrl) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (host !== 'linkedin.com' && !host.endsWith('.linkedin.com')) return null;
  return `https://${host}${url.pathname}`;
}

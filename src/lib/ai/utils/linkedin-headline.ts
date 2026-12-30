// Import-free: shared by the Brand Boost UI, the PDF schema and Convex-bundled code.

/** The one list of headline focuses: tool schema, PDF schema, UI and PDF labels read it. */
export const LINKEDIN_HEADLINE_FOCUSES = ['search', 'authority', 'engagement'] as const;
export type LinkedInHeadlineFocus = (typeof LINKEDIN_HEADLINE_FOCUSES)[number];

/**
 * A Brand Boost headline rewrite. The model returns `{ text, focus }`; the
 * persisted `linkedinReviews.analysis.rewrites.headlines` keeps the text only
 * (`prepareLinkedInAnalysisForSave`), so history rows hold plain strings.
 */
export type LinkedInHeadline = string | { text: string; focus: LinkedInHeadlineFocus };

/** The headline as text plus its focus when the shape still carries one. */
export function linkedInHeadlineParts(headline: LinkedInHeadline): { text: string; focus?: LinkedInHeadlineFocus } {
  return typeof headline === 'string' ? { text: headline } : headline;
}

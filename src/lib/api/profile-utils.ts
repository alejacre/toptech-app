import { api } from '../../../convex/_generated/api';
import type { ConvexHttpClient } from 'convex/browser';
import type { Locale } from '@/i18n/locales';
import { buildConfirmedFactsBlock, buildProfileContextBlock } from '@/lib/ai/utils/profile-context';

/**
 * Whoever reads the profile as the signed-in user: a web route's AuthContext or
 * the user MCP's impersonating client (`{ convex: client }`), so both build
 * the exact same prompt context.
 */
export type ProfileSource = { convex: Pick<ConvexHttpClient, 'query'> };

/** The profile block that personalizes a system prompt; undefined without a profile. */
export async function fetchProfileContext(auth: ProfileSource, locale: Locale): Promise<string | undefined> {
  return (await fetchProfileBlocks(auth, locale)).profileContext;
}

/**
 * Both profile blocks in one round trip: the full context that personalizes the
 * system prompt, and the factual subset that CV Roast puts in the user message so
 * its output gate treats confirmed facts as grounded. Either is undefined when
 * the person has none.
 *
 * A failed read degrades to no profile on purpose: both blocks only add to the
 * request (the analysis runs without personalization, and without confirmed
 * facts the gate only gets stricter), so a profile outage never blocks a tool.
 */
export async function fetchProfileBlocks(
  auth: ProfileSource,
  locale: Locale,
): Promise<{ profileContext?: string; confirmedFacts?: string }> {
  try {
    const profile = await auth.convex.query(api.onboarding.getMyProfile, {});
    if (!profile) return {};
    const profileContext = buildProfileContextBlock({
      summary: profile.summary,
      structuredProfile: profile.structuredProfile,
      locale,
    });
    const confirmedFacts = buildConfirmedFactsBlock({ structuredProfile: profile.structuredProfile, locale });
    return { profileContext: profileContext || undefined, confirmedFacts: confirmedFacts || undefined };
  } catch (error) {
    console.warn('Profile context fetch failed:', error);
    return {};
  }
}

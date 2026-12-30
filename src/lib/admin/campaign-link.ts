import { normalizeLabel } from '../../../convex/lib/acquisition';
import { withoutEmailParams } from '@/lib/email/address-mask';
import { SITE_URL } from '@/lib/seo/localized-metadata';

/**
 * Campaign link builder shared by the admin dashboard and the staff MCP
 * `create_campaign_link`. Kept out of `src/lib/acquisition.ts` so the public
 * tracker bundle does not pull in the SEO modules.
 */

/** Public pages a campaign link may land on, before the launch flag (see `campaignLinkPaths`). */
export const CAMPAIGN_LINK_PATHS = ['/', '/diagnostico', '/pricing'] as const;
export type CampaignLinkPath = (typeof CAMPAIGN_LINK_PATHS)[number];

/** Sources the admin link maker offers, each with the medium it implies. */
export const CAMPAIGN_LINK_SOURCES = ['linkedin', 'instagram', 'newsletter', 'whatsapp'] as const;
export type CampaignLinkSource = (typeof CAMPAIGN_LINK_SOURCES)[number];

/** Mediums the admin link maker offers: a post, a direct message, an ad, an email. */
export const CAMPAIGN_LINK_MEDIUMS = ['social', 'dm', 'paid', 'email'] as const;
export type CampaignLinkMedium = (typeof CAMPAIGN_LINK_MEDIUMS)[number];

const MEDIUM_BY_SOURCE: Record<CampaignLinkSource, CampaignLinkMedium> = {
  linkedin: 'social',
  instagram: 'social',
  newsletter: 'email',
  whatsapp: 'dm',
};

/**
 * The `utm_medium` a known source implies (a post, an email, a direct
 * message), or null for any other source, which must then name its medium.
 */
export function inferCampaignMedium(source: string): CampaignLinkMedium | null {
  const label = campaignLabel(source);
  return (CAMPAIGN_LINK_SOURCES as readonly string[]).includes(label)
    ? MEDIUM_BY_SOURCE[label as CampaignLinkSource]
    : null;
}

/** A UTM label as the stored touch will keep it, with spaces turned into dashes. */
export function campaignLabel(value: string): string {
  return (normalizeLabel(value) ?? '').replace(/ /g, '-');
}

/**
 * The landing pages live in a deployment: the diagnostic only while its
 * launch flag is on (`isCareerDiagnosticEnabled`, read server-side through
 * `enabledCampaignLinkPaths`). The retired /oferta is no campaign page.
 */
export function campaignLinkPaths(flags: { diagnostic: boolean }): CampaignLinkPath[] {
  return CAMPAIGN_LINK_PATHS.filter((path) => path !== '/diagnostico' || flags.diagnostic);
}

export interface CampaignLinkInput {
  source: string;
  medium: string;
  campaign: string;
  /** Landing page, `/` by default. */
  path?: string;
  /** Pages allowed (default: every campaign landing page). */
  paths?: readonly CampaignLinkPath[];
}

/** Why no link can be built: a page outside `paths`, a blank label, or a label holding an email address. */
export type CampaignLinkProblem = 'path' | 'blank' | 'email';

function linkParts(input: CampaignLinkInput): { problem: CampaignLinkProblem } | { url: string } {
  const path = input.path ?? '/';
  if (!((input.paths ?? CAMPAIGN_LINK_PATHS) as readonly string[]).includes(path)) return { problem: 'path' };
  const labels = {
    utm_source: campaignLabel(input.source),
    utm_medium: campaignLabel(input.medium),
    utm_campaign: campaignLabel(input.campaign),
  };
  if (!labels.utm_source || !labels.utm_medium || !labels.utm_campaign) return { problem: 'blank' };
  const url = `${SITE_URL}${path}?${new URLSearchParams(labels).toString()}`;
  // src/proxy.ts strips any query parameter carrying an address: the link would land untagged.
  if (withoutEmailParams(url) !== url) return { problem: 'email' };
  return { url };
}

/** What stops `buildCampaignLink`, or null when the link can be built. */
export function campaignLinkProblem(input: CampaignLinkInput): CampaignLinkProblem | null {
  const parts = linkParts(input);
  return 'problem' in parts ? parts.problem : null;
}

/**
 * A `utm_source` / `utm_medium` / `utm_campaign` link to a public page, or
 * null when a label is empty or holds an email address, or the path is not
 * an allowed landing page (see `campaignLinkProblem`).
 */
export function buildCampaignLink(input: CampaignLinkInput): string | null {
  const parts = linkParts(input);
  return 'url' in parts ? parts.url : null;
}

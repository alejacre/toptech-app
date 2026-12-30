import { isCareerDiagnosticEnabled } from '@/lib/career-diagnostic/flag';
import { campaignLinkPaths, type CampaignLinkPath } from './campaign-link';

/**
 * Server-side only: the campaign landing pages live here, read from the same
 * launch flag as `/diagnostico` (not exposed to the browser). The admin
 * dashboard passes the list to the link maker; the MCP `create_campaign_link`
 * accepts only these pages.
 */
export function enabledCampaignLinkPaths(): CampaignLinkPath[] {
  return campaignLinkPaths({ diagnostic: isCareerDiagnosticEnabled() });
}

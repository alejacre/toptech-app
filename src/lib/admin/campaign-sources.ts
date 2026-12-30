import type { FunctionReturnType } from 'convex/server';
import type { api } from '../../../convex/_generated/api';
import { CLICK_ID_TYPES, compareBySignups, NO_SOURCE, UNATTRIBUTED_SOURCE } from '../../../convex/lib/acquisition';

/**
 * Rolls `acquisition.getStats` campaign groups up to one row per source for the
 * admin campaigns panel. The synthetic source labels are the ones `campaignOf`
 * in `convex/acquisition.ts` emits.
 */

export type CampaignStats = FunctionReturnType<typeof api.acquisition.getStats>;
export type CampaignGroup = CampaignStats['campaigns'][number];

export type SourceLabel =
  | { kind: 'unattributed' }
  | { kind: 'noSource' }
  | { kind: 'referral'; value: string }
  | { kind: 'adClick'; value: string }
  | { kind: 'named'; value: string };

export interface CampaignSourceRow {
  source: string;
  signups: number;
  onboarded: number;
  paid: number;
  /** The source's groups, most signups first. */
  campaigns: CampaignGroup[];
  /** Whether any group names a campaign or a medium worth showing. */
  expandable: boolean;
}

/** Exactly the shapes `campaignOf` emits; anything else is a real label shown as is. */
const REFERRAL = /^\(referral: ([a-z0-9.-]+)\)$/;
const AD_CLICK = new RegExp(`^\\(ad click: (${CLICK_ID_TYPES.join('|')})\\)$`);

export function sourceLabel(source: string): SourceLabel {
  if (source === UNATTRIBUTED_SOURCE) return { kind: 'unattributed' };
  if (source === NO_SOURCE) return { kind: 'noSource' };
  const referral = REFERRAL.exec(source);
  if (referral) return { kind: 'referral', value: referral[1] };
  const adClick = AD_CLICK.exec(source);
  if (adClick) return { kind: 'adClick', value: adClick[1] };
  return { kind: 'named', value: source };
}

export function groupCampaignsBySource(groups: readonly CampaignGroup[]): CampaignSourceRow[] {
  const bySource = new Map<string, CampaignSourceRow>();
  for (const group of groups) {
    const row = bySource.get(group.source) ?? {
      source: group.source,
      signups: 0,
      onboarded: 0,
      paid: 0,
      campaigns: [],
      expandable: false,
    };
    row.signups += group.signups;
    row.onboarded += group.onboarded;
    row.paid += group.paid;
    row.campaigns.push(group);
    if (group.campaign !== null || group.medium !== null) row.expandable = true;
    bySource.set(group.source, row);
  }

  const rows = [...bySource.values()];
  for (const row of rows) row.campaigns.sort((a, b) => b.signups - a.signups);
  return rows.sort((a, b) => compareBySignups(a, b) || a.source.localeCompare(b.source));
}

export type CampaignCounts = { signups: number; onboarded: number; paid: number };

export interface CampaignSummary {
  /** Attributed sources, most signups first. */
  rows: CampaignSourceRow[];
  /** Signups without a touch (no cookie consent, a direct visit or an untagged link); null when there are none. */
  unattributed: CampaignCounts | null;
  /** Every signup, attributed and unattributed. */
  totals: CampaignCounts;
}

export function summarizeCampaigns(stats: CampaignStats): CampaignSummary {
  const all = groupCampaignsBySource(stats.campaigns);
  const unattributed = all.find((row) => row.source === UNATTRIBUTED_SOURCE);
  const { signups, onboarded, paid } = stats.totals;
  return {
    rows: all.filter((row) => row !== unattributed),
    unattributed: unattributed
      ? { signups: unattributed.signups, onboarded: unattributed.onboarded, paid: unattributed.paid }
      : null,
    totals: { signups, onboarded, paid },
  };
}

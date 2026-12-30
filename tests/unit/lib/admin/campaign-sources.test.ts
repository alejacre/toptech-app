// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { groupCampaignsBySource, sourceLabel, summarizeCampaigns } from '@/lib/admin/campaign-sources';

const group = (
  source: string,
  campaign: string | null,
  medium: string | null,
  signups: number,
  onboarded = 0,
  paid = 0,
) => ({
  source,
  medium,
  campaign,
  signups,
  onboarded,
  paid,
});

describe('sourceLabel', () => {
  it('names the three synthetic sources the stats query emits', () => {
    expect(sourceLabel('(unattributed)')).toEqual({ kind: 'unattributed' });
    expect(sourceLabel('(referral: news.ycombinator.com)')).toEqual({
      kind: 'referral',
      value: 'news.ycombinator.com',
    });
    expect(sourceLabel('(ad click: gclid)')).toEqual({ kind: 'adClick', value: 'gclid' });
  });

  it('names the row for a touch with a campaign but no source', () => {
    expect(sourceLabel('(no source)')).toEqual({ kind: 'noSource' });
  });

  it('shows anything that is not exactly a synthetic shape as raw text', () => {
    for (const raw of [
      '(referral: )',
      '(referral: a b)',
      '(ad click: unknown)',
      '(ad click: gclid',
      '(Unattributed)',
    ]) {
      expect(sourceLabel(raw)).toEqual({ kind: 'named', value: raw });
    }
  });

  it('keeps a UTM source as it is', () => {
    expect(sourceLabel('linkedin')).toEqual({ kind: 'named', value: 'linkedin' });
  });
});

describe('groupCampaignsBySource', () => {
  it('sums each source across its campaigns', () => {
    const [linkedin] = groupCampaignsBySource([
      group('linkedin', 'post1', 'social', 3, 2, 1),
      group('linkedin', 'dm-oct', 'dm', 2, 1, 0),
    ]);

    expect(linkedin).toMatchObject({ source: 'linkedin', signups: 5, onboarded: 3, paid: 1, expandable: true });
    expect(linkedin.campaigns.map((c) => c.campaign)).toEqual(['post1', 'dm-oct']);
  });

  it('sorts sources by signups and always puts the unattributed row last', () => {
    const rows = groupCampaignsBySource([
      group('(unattributed)', null, null, 50),
      group('instagram', 'reel', 'social', 2),
      group('linkedin', 'post1', 'social', 4),
      group('(referral: google.com)', null, null, 3),
    ]);

    expect(rows.map((row) => row.source)).toEqual([
      'linkedin',
      '(referral: google.com)',
      'instagram',
      '(unattributed)',
    ]);
  });

  it('sorts the campaigns inside a source by signups', () => {
    const [row] = groupCampaignsBySource([group('linkedin', 'small', null, 1), group('linkedin', 'big', null, 9)]);
    expect(row.campaigns.map((c) => c.campaign)).toEqual(['big', 'small']);
  });

  it('expands only sources whose groups name a campaign or a medium', () => {
    const rows = groupCampaignsBySource([
      group('(referral: google.com)', null, null, 3),
      group('newsletter', null, 'email', 2),
    ]);

    expect(rows.find((row) => row.source === '(referral: google.com)')!.expandable).toBe(false);
    expect(rows.find((row) => row.source === 'newsletter')!.expandable).toBe(true);
  });

  it('returns no rows for no groups', () => {
    expect(groupCampaignsBySource([])).toEqual([]);
  });
});

describe('summarizeCampaigns', () => {
  const stats = {
    period: { days: 30, startAt: 0, endAt: 1 },
    totals: { signups: 20, tagged: 6, attributed: 9, onboarded: 10, paid: 4 },
    campaigns: [
      group('linkedin', 'post1', 'social', 6, 3, 2),
      group('(referral: google.com)', null, null, 3, 1, 1),
      group('(unattributed)', null, null, 11, 6, 1),
    ],
    truncated: false,
  };

  it('keeps the unattributed group apart from the attributed sources, as the last row', () => {
    const { rows, unattributed } = summarizeCampaigns(stats);
    expect(rows.map((row) => row.source)).toEqual(['linkedin', '(referral: google.com)']);
    expect(unattributed).toEqual({ signups: 11, onboarded: 6, paid: 1 });
  });

  it('totals every signup, attributed and unattributed', () => {
    expect(summarizeCampaigns(stats).totals).toEqual({ signups: 20, onboarded: 10, paid: 4 });
  });

  it('has no unattributed row when every signup came from a campaign', () => {
    const { unattributed } = summarizeCampaigns({ ...stats, campaigns: stats.campaigns.slice(0, 2) });
    expect(unattributed).toBeNull();
  });
});

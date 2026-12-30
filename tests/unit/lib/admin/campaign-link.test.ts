// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readTouchFromLocation } from '@/lib/acquisition';
import {
  buildCampaignLink,
  CAMPAIGN_LINK_PATHS,
  CAMPAIGN_LINK_SOURCES,
  campaignLabel,
  campaignLinkPaths,
  campaignLinkProblem,
  inferCampaignMedium,
} from '@/lib/admin/campaign-link';
import { enabledCampaignLinkPaths } from '@/lib/admin/campaign-link-paths';

const OWN_HOST = 'www.toptech.es';

describe('campaignLabel', () => {
  it('trims, lowercases and turns spaces into dashes', () => {
    expect(campaignLabel('  Lanzamiento  Octubre ')).toBe('lanzamiento-octubre');
  });

  it('caps the label at 100 characters, like the stored touch', () => {
    expect(campaignLabel('a'.repeat(150))).toHaveLength(100);
  });

  it('returns an empty string for blank input', () => {
    expect(campaignLabel('   ')).toBe('');
  });
});

describe('buildCampaignLink', () => {
  it('builds a tagged link on the canonical site URL', () => {
    expect(buildCampaignLink({ source: 'LinkedIn', medium: 'social', campaign: 'Post 1', path: '/diagnostico' })).toBe(
      'https://www.toptech.es/diagnostico?utm_source=linkedin&utm_medium=social&utm_campaign=post-1',
    );
  });

  it('defaults to the home page', () => {
    expect(buildCampaignLink({ source: 'newsletter', medium: 'email', campaign: 'nov' })).toBe(
      'https://www.toptech.es/?utm_source=newsletter&utm_medium=email&utm_campaign=nov',
    );
  });

  it('encodes characters that are not URL-safe', () => {
    expect(buildCampaignLink({ source: 'whatsapp', medium: 'dm', campaign: 'oferta&50%' })).toBe(
      'https://www.toptech.es/?utm_source=whatsapp&utm_medium=dm&utm_campaign=oferta%2650%25',
    );
  });

  it('round-trips through the landing-page reader with the same labels', () => {
    const url = buildCampaignLink({ source: 'Instagram', medium: 'paid', campaign: 'Black Friday', path: '/pricing' })!;
    expect(readTouchFromLocation(url, '', OWN_HOST)).toEqual({
      source: 'instagram',
      medium: 'paid',
      campaign: 'black-friday',
      landingPath: '/pricing',
    });
  });

  it('returns null when a label is empty', () => {
    expect(buildCampaignLink({ source: 'linkedin', medium: 'social', campaign: '  ' })).toBeNull();
    expect(buildCampaignLink({ source: '', medium: 'social', campaign: 'x' })).toBeNull();
  });

  it('refuses a label that would pose as a synthetic report row', () => {
    expect(buildCampaignLink({ source: '(unattributed)', medium: 'social', campaign: 'x' })).toBeNull();
  });

  it('only links to the public landing pages', () => {
    expect(CAMPAIGN_LINK_PATHS).toEqual(['/', '/diagnostico', '/pricing']);
    // The retired coaching offer page is no campaign destination any more.
    expect(buildCampaignLink({ source: 'a', medium: 'b', campaign: 'c', path: '/oferta' })).toBeNull();
    expect(buildCampaignLink({ source: 'a', medium: 'b', campaign: 'c', path: '/admin' })).toBeNull();
    expect(buildCampaignLink({ source: 'a', medium: 'b', campaign: 'c', path: '//evil.com' })).toBeNull();
  });
});

describe('campaign links with an email address', () => {
  // src/proxy.ts strips any query parameter holding an address, so such a link would land untagged.
  it.each([
    { source: 'linkedin', medium: 'social', campaign: 'ana@example.com' },
    { source: 'ana.perez@gmail.com', medium: 'dm', campaign: 'nov' },
    { source: 'newsletter', medium: 'equipo%40toptech.es', campaign: 'nov' },
  ])('refuses %o', (input) => {
    expect(buildCampaignLink(input)).toBeNull();
    expect(campaignLinkProblem(input)).toBe('email');
  });

  it('keeps an at-sign that is not an address', () => {
    expect(buildCampaignLink({ source: 'instagram', medium: 'social', campaign: '@toptech' })).toBe(
      'https://www.toptech.es/?utm_source=instagram&utm_medium=social&utm_campaign=%40toptech',
    );
  });

  it('names a blank label before an address', () => {
    expect(campaignLinkProblem({ source: 'ana@example.com', medium: 'dm', campaign: ' ' })).toBe('blank');
    expect(campaignLinkProblem({ source: 'a', medium: 'b', campaign: 'c' })).toBeNull();
  });
});

describe('campaign link pages', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('drops the diagnostic while its launch flag is off; the retired offer is never a page', () => {
    expect(campaignLinkPaths({ diagnostic: false })).toEqual(['/', '/pricing']);
    expect(campaignLinkPaths({ diagnostic: true })).toEqual(CAMPAIGN_LINK_PATHS);
    expect(CAMPAIGN_LINK_PATHS).not.toContain('/oferta');
  });

  it('refuses a page outside the enabled ones', () => {
    const paths = campaignLinkPaths({ diagnostic: false });
    expect(buildCampaignLink({ source: 'a', medium: 'b', campaign: 'c', path: '/diagnostico', paths })).toBeNull();
    expect(campaignLinkProblem({ source: 'a', medium: 'b', campaign: 'c', path: '/diagnostico', paths })).toBe('path');
    expect(campaignLinkProblem({ source: 'a', medium: 'b', campaign: 'c', path: '/oferta' })).toBe('path');
    expect(buildCampaignLink({ source: 'a', medium: 'b', campaign: 'c', path: '/pricing', paths })).not.toBeNull();
  });

  it('reads the same launch flag as the diagnostic page itself', () => {
    vi.stubEnv('CAREER_DIAGNOSTIC_ENABLED', 'true');
    expect(enabledCampaignLinkPaths()).toEqual(CAMPAIGN_LINK_PATHS);
    vi.stubEnv('CAREER_DIAGNOSTIC_ENABLED', 'false');
    expect(enabledCampaignLinkPaths()).toEqual(['/', '/pricing']);
  });
});

describe('inferCampaignMedium', () => {
  it('infers the medium of the four sources the link maker offers', () => {
    expect(CAMPAIGN_LINK_SOURCES).toEqual(['linkedin', 'instagram', 'newsletter', 'whatsapp']);
    expect(inferCampaignMedium('linkedin')).toBe('social');
    expect(inferCampaignMedium('instagram')).toBe('social');
    expect(inferCampaignMedium('newsletter')).toBe('email');
    expect(inferCampaignMedium('whatsapp')).toBe('dm');
  });

  it('reads the source the way the stored touch keeps it', () => {
    expect(inferCampaignMedium('  LinkedIn ')).toBe('social');
  });

  it('infers nothing for any other source', () => {
    expect(inferCampaignMedium('tiktok')).toBeNull();
    expect(inferCampaignMedium('')).toBeNull();
  });
});

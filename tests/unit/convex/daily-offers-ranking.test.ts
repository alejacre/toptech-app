// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  isWorkableRegion,
  pickDailyOffers,
  scoreOffer,
  type MatchCriteria,
  type OfferCandidate,
} from '../../../convex/lib/dailyOffers/ranking';

const criteria: MatchCriteria = {
  roles: [
    { title: 'Customer Success Manager', atsKeywords: ['HubSpot', 'Onboarding', 'Churn'] },
    { title: 'Account Manager', atsKeywords: [] },
  ],
  workMode: 'any',
  location: 'Madrid',
};

const offer = (overrides: Partial<OfferCandidate> = {}): OfferCandidate => ({
  id: 'p1',
  company: 'Acme',
  title: 'Customer Success Manager',
  location: 'Madrid, Spain',
  workMode: undefined,
  description: '',
  ...overrides,
});

describe('scoreOffer', () => {
  it('matches a posting whose title carries the target role, ignoring case and accents', () => {
    const match = scoreOffer(offer({ title: 'Senior CUSTOMER Success Manager (Iberia)' }), criteria);
    expect(match?.matchedRole).toBe('Customer Success Manager');
  });

  it('rejects a posting that shares only a generic word with the role', () => {
    expect(scoreOffer(offer({ title: 'Engineering Manager' }), criteria)).toBeNull();
  });

  it('ranks keyword evidence in the description above a bare title match', () => {
    const bare = scoreOffer(offer(), criteria)!;
    const rich = scoreOffer(
      offer({ description: 'You will own onboarding and reduce churn using HubSpot.' }),
      criteria,
    )!;
    expect(rich.score).toBeGreaterThan(bare.score);
    expect(rich.matchedKeywords).toEqual(['HubSpot', 'Onboarding', 'Churn']);
  });

  it('matches keywords as whole words, ignoring accents and case', () => {
    const java = { ...criteria, roles: [{ title: 'Backend Engineer', atsKeywords: ['Java', 'Gestión', 'C#'] }] };
    const match = scoreOffer(
      offer({ title: 'Backend Engineer', description: 'JavaScript and TypeScript, gestion de equipos, C# APIs' }),
      java,
    );
    expect(match?.matchedKeywords).toEqual(['Gestión', 'C#']);
  });

  it('only keeps postings the user can work from', () => {
    expect(scoreOffer(offer({ location: 'Santiago de Chile' }), criteria)).toBeNull();
    expect(scoreOffer(offer({ location: 'Barcelona, Spain' }), criteria)).toBeNull();
    expect(scoreOffer(offer({ location: 'Barcelona, Spain', workMode: 'remote' }), criteria)).not.toBeNull();
    expect(scoreOffer(offer({ location: 'Remote - EMEA' }), criteria)).not.toBeNull();
    expect(scoreOffer(offer({ location: 'Remote - US only' }), criteria)).toBeNull();
  });

  it('matches the city part of a saved "City, Country" location, and country-wide Spanish ads', () => {
    const withCountry = { ...criteria, location: 'Madrid, Spain' };
    expect(scoreOffer(offer({ location: 'Madrid' }), withCountry)).not.toBeNull();
    expect(scoreOffer(offer({ location: 'Spain' }), withCountry)).not.toBeNull();
    expect(scoreOffer(offer({ location: 'Sevilla, Spain' }), withCountry)).toBeNull();
  });

  it('does not mistake San Francisco for San Sebastián', () => {
    expect(scoreOffer(offer({ location: 'San Francisco, CA' }), { ...criteria, location: undefined })).toBeNull();
    expect(scoreOffer(offer({ location: 'San Sebastián' }), { ...criteria, location: undefined })).not.toBeNull();
    expect(isWorkableRegion('San Francisco, CA', undefined)).toBe(false);
    expect(isWorkableRegion('Remote - US', 'remote')).toBe(false);
    expect(isWorkableRegion('Remote - EMEA', 'remote')).toBe(true);
  });

  it('without a preferred city, accepts anywhere in Spain or remote in Europe', () => {
    const anywhere = { ...criteria, location: undefined };
    expect(scoreOffer(offer({ location: 'Valencia' }), anywhere)).not.toBeNull();
    expect(scoreOffer(offer({ location: 'Warsaw', workMode: 'remote' }), anywhere)).toBeNull();
    expect(scoreOffer(offer({ location: 'Europe', workMode: 'remote' }), anywhere)).not.toBeNull();
  });

  it('a remote-only user gets only remote postings', () => {
    const remote = { ...criteria, workMode: 'remote' as const };
    expect(scoreOffer(offer({ workMode: 'onsite' }), remote)).toBeNull();
    expect(scoreOffer(offer({ workMode: 'remote', location: 'Spain' }), remote)).not.toBeNull();
  });
});

describe('pickDailyOffers', () => {
  const many = [
    offer({ id: 'a', company: 'One', description: 'HubSpot onboarding churn' }),
    offer({ id: 'b', company: 'One', description: 'HubSpot' }),
    offer({ id: 'c', company: 'Two', title: 'Account Manager' }),
    offer({ id: 'd', company: 'Three', description: 'onboarding' }),
    offer({ id: 'e', company: 'Four' }),
    offer({ id: 'f', company: 'Five' }),
    offer({ id: 'g', company: 'Six' }),
    offer({ id: 'h', company: 'Seven', title: 'Chef' }),
  ];

  it('returns at most five, best first, one per company', () => {
    const picks = pickDailyOffers(many, criteria, { excludeIds: new Set(), excludeCompanies: new Set() });
    expect(picks).toHaveLength(5);
    expect(picks[0].id).toBe('a');
    expect(new Set(picks.map((p) => p.company)).size).toBe(5);
    expect(picks.map((p) => p.id)).not.toContain('h');
  });

  it('skips postings already proposed and companies the user already applied to or discarded', () => {
    const picks = pickDailyOffers(many, criteria, {
      excludeIds: new Set(['a']),
      excludeCompanies: new Set(['three']),
    });
    expect(picks.map((p) => p.id)).toEqual(expect.arrayContaining(['b']));
    expect(picks.map((p) => p.id)).not.toContain('a');
    expect(picks.map((p) => p.id)).not.toContain('d');
  });

  it('skips titles and locations the user discarded', () => {
    const picks = pickDailyOffers(
      [
        offer({ id: 'x', company: 'X', title: 'Account Manager' }),
        offer({ id: 'y', company: 'Y', location: 'Remote - EMEA' }),
      ],
      criteria,
      {
        excludeIds: new Set(),
        excludeCompanies: new Set(),
        excludeTitles: new Set(['account manager']),
        excludeLocations: new Set(['remote emea']),
      },
    );
    expect(picks).toEqual([]);
  });

  it('returns nothing when the user has no target roles', () => {
    expect(
      pickDailyOffers(many, { ...criteria, roles: [] }, { excludeIds: new Set(), excludeCompanies: new Set() }),
    ).toEqual([]);
  });
});

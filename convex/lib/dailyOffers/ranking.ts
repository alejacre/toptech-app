/**
 * Deterministic ranking of the daily offers. It runs for free on every user
 * every day, so it uses no AI: the full Job Fit stays an explicit, per-offer
 * action that counts as one use.
 *
 * A posting qualifies when its title carries one of the user's target roles
 * and the user can work from its location (their city, anywhere in Spain, or
 * remote within Europe; with a city, ads there or country-wide in Spain). The score then rewards the role's ATS keywords in
 * the posting and a matching work mode.
 */
import { foldText } from '../../../src/lib/utils/fold-text';
import type { PostingWorkMode } from './ats';

export type UserWorkMode = PostingWorkMode | 'any';

export interface MatchCriteria {
  roles: { title: string; atsKeywords: string[] }[];
  workMode: UserWorkMode;
  /** The user's city, if they gave one. */
  location: string | undefined;
}

export interface OfferCandidate {
  id: string;
  company: string;
  title: string;
  location: string | undefined;
  workMode: PostingWorkMode | undefined;
  description: string;
  /** Breaks score ties: newer ads first. */
  postedAt?: number;
}

export interface OfferMatch {
  /** 0-100. */
  score: number;
  matchedRole: string;
  matchedKeywords: string[];
}

export const DAILY_OFFERS_PER_DAY = 5;

/** What the user's history rules out: ads already proposed and discarded companies, titles, locations. */
export interface OfferExclusions {
  excludeIds: Set<string>;
  excludeCompanies: Set<string>;
  /** Normalized titles discarded as not the role or the wrong level. */
  excludeTitles?: Set<string>;
  /** Normalized locations discarded by location. */
  excludeLocations?: Set<string>;
}

export function isExcluded(offer: OfferCandidate, exclude: OfferExclusions): boolean {
  return (
    exclude.excludeIds.has(offer.id) ||
    exclude.excludeCompanies.has(companyKey(offer.company)) ||
    (exclude.excludeTitles?.has(normalize(offer.title)) ?? false) ||
    (offer.location !== undefined && (exclude.excludeLocations?.has(normalize(offer.location)) ?? false))
  );
}

/** Words that say nothing about the role on their own ("Engineering Manager" is not "Account Manager"). */
const GENERIC = new Set(
  'manager senior junior jr sr lead head chief principal staff associate assistant intern internship trainee specialist of de del la el los las the and y e en for para a to in i ii iii'.split(
    ' ',
  ),
);
const SPANISH_CITIES = new Set(
  'madrid barcelona valencia sevilla seville malaga bilbao zaragoza alicante palma murcia valladolid vigo coruna granada donostia'.split(
    ' ',
  ),
);
const SPAIN_COUNTRY = new Set(['spain', 'espana']);
/** Two-word cities, matched as phrases so "San Francisco" is not San Sebastián. */
const SPANISH_CITY_PHRASES = ['san sebastian', 'las palmas', 'santa cruz de tenerife'];
const EUROPE = new Set(['europe', 'european', 'emea', 'eu', 'cet']);

export function normalize(value: string): string {
  return foldText(value)
    .replace(/[^a-z0-9+#]+/g, ' ')
    .trim();
}

const tokens = (value: string): string[] => normalize(value).split(' ').filter(Boolean);

/** Key used to compare employers across feeds, the tracker and discards. */
export const companyKey = normalize;

function roleMatch(postingTitle: string, roleTitle: string): number {
  const titleTokens = new Set(tokens(postingTitle));
  const all = tokens(roleTitle);
  const significant = all.filter((t) => !GENERIC.has(t));
  const required = significant.length > 0 ? significant : all;
  if (required.length === 0) return 0;
  const hits = required.filter((t) => titleTokens.has(t)).length / required.length;
  const needed = required.length >= 3 ? 2 / 3 : 1;
  return hits >= needed ? hits : 0;
}

function region(location: string | undefined, workMode: PostingWorkMode | undefined) {
  const place = tokens(location ?? '');
  const text = ` ${place.join(' ')} `;
  const city = place.some((t) => SPANISH_CITIES.has(t)) || SPANISH_CITY_PHRASES.some((p) => text.includes(` ${p} `));
  const inSpain = city || place.some((t) => SPAIN_COUNTRY.has(t));
  return {
    place,
    inSpain,
    countryWideSpain: inSpain && !city,
    inEurope: inSpain || place.some((t) => EUROPE.has(t)),
    remote: workMode === 'remote' || place.includes('remote') || place.includes('remoto'),
  };
}

/** Ingest filter: keep only ads the ranking can ever propose, in Spain or open to Europe. */
export function isWorkableRegion(location: string | undefined, workMode: PostingWorkMode | undefined): boolean {
  return region(location, workMode).inEurope;
}

function canWorkFrom(offer: OfferCandidate, criteria: MatchCriteria): boolean {
  const { place, inSpain, countryWideSpain, inEurope, remote } = region(offer.location, offer.workMode);

  if (criteria.workMode === 'remote') return remote && inEurope;
  if (remote && inEurope) return true;
  // "Madrid, Spain" → "madrid": the city part is what an ad's location names.
  const city = criteria.location ? normalize(criteria.location.split(',')[0] ?? '') : '';
  if (city) return ` ${place.join(' ')} `.includes(` ${city} `) || countryWideSpain;
  return inSpain;
}

function keywordsIn(text: string, keywords: string[]): string[] {
  const haystack = ` ${normalize(text)} `;
  return keywords.filter((keyword) => {
    const needle = normalize(keyword);
    return needle !== '' && haystack.includes(` ${needle} `);
  });
}

export function scoreOffer(offer: OfferCandidate, criteria: MatchCriteria): OfferMatch | null {
  if (!canWorkFrom(offer, criteria)) return null;
  let best: { role: MatchCriteria['roles'][number]; fit: number } | null = null;
  for (const role of criteria.roles) {
    const fit = roleMatch(offer.title, role.title);
    if (fit > 0 && (!best || fit > best.fit)) best = { role, fit };
  }
  if (!best) return null;

  const matchedKeywords = keywordsIn(`${offer.title} ${offer.description}`, best.role.atsKeywords);
  const modeScore =
    criteria.workMode === 'any' || offer.workMode === criteria.workMode ? 15 : offer.workMode === undefined ? 7 : 0;
  const score = Math.round(60 * best.fit + 25 * Math.min(1, matchedKeywords.length / 3) + modeScore);
  return { score, matchedRole: best.role.title, matchedKeywords };
}

export function pickDailyOffers(
  candidates: OfferCandidate[],
  criteria: MatchCriteria,
  exclude: OfferExclusions,
  limit = DAILY_OFFERS_PER_DAY,
): (OfferCandidate & OfferMatch)[] {
  const scored = candidates
    .filter((c) => !isExcluded(c, exclude))
    .map((c) => {
      const match = scoreOffer(c, criteria);
      return match ? { ...c, ...match } : null;
    })
    .filter((c): c is OfferCandidate & OfferMatch => c !== null)
    .sort((a, b) => b.score - a.score || (b.postedAt ?? 0) - (a.postedAt ?? 0));

  const seen = new Set<string>();
  const picks: (OfferCandidate & OfferMatch)[] = [];
  for (const candidate of scored) {
    const key = companyKey(candidate.company);
    if (seen.has(key)) continue;
    seen.add(key);
    picks.push(candidate);
    if (picks.length === limit) break;
  }
  return picks;
}

import type { CompanyType } from '@/lib/ai/prompts/mock-interview/types';
import { foldText } from '@/lib/utils/fold-text';

/**
 * The companies a voice interview can be for. `COMPANY_TYPES` (the prompts)
 * says which exist; this module says how each is shown and named, for the
 * setup screen, the call, the report and the prompts alike.
 */

export type NamedCompany = Exclude<CompanyType, 'general'>;

/** Brand names, in the order the setup screen shows them. */
const BRAND_NAMES: Record<NamedCompany, string> = {
  amazon: 'Amazon',
  apple: 'Apple',
  aws: 'AWS',
  google: 'Google',
  meta: 'Meta',
  microsoft: 'Microsoft',
  salesforce: 'Salesforce',
  netflix: 'Netflix',
  linkedin: 'LinkedIn',
  bcg: 'BCG',
  ibm: 'IBM',
  loreal: "L'Oréal",
  revolut: 'Revolut',
  uber: 'Uber',
};

/** Companies with their own interviewer context and logo, in display order. */
export const NAMED_COMPANIES = Object.keys(BRAND_NAMES) as NamedCompany[];

export function isNamedCompany(company: string | null | undefined): company is NamedCompany {
  return typeof company === 'string' && Object.hasOwn(BRAND_NAMES, company);
}

export function brandName(company: NamedCompany): string {
  return BRAND_NAMES[company];
}

/**
 * The name of the company an interview is for: the brand of a named company,
 * else the typed name, else the candidatura's company. Null when none is known
 * (a general interview with no name); each caller says what to show then.
 */
export function companyLabel(company: string, companyName?: string | null, jobCompany?: string | null): string | null {
  if (isNamedCompany(company)) return BRAND_NAMES[company];
  return companyName?.trim() || jobCompany?.trim() || null;
}

/** The name the interviewer, the coach and the report say: never empty. */
export function interviewCompanyName(company: string, companyName?: string | null, jobCompany?: string | null): string {
  return companyLabel(company, companyName, jobCompany) ?? 'General';
}

/**
 * The named company an application's company refers to. "Amazon Web Services"
 * is AWS and "L'Oréal España" is L'Oréal, so the match ignores case, accents
 * and punctuation.
 */
export function matchCompany(name: string | null | undefined): NamedCompany | null {
  if (!name) return null;
  const words = foldText(name)
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  if (words.length === 0) return null;
  const phrase = ` ${words.join(' ')} `;
  if (phrase.includes(' amazon web services ')) return 'aws';
  if (phrase.includes(' boston consulting group ')) return 'bcg';
  // Whole words only ("Metadata Labs" is not Meta), joining pairs for "L'Oréal".
  const tokens = new Set([...words, ...words.slice(1).map((word, index) => words[index] + word)]);
  return NAMED_COMPANIES.find((company) => tokens.has(company)) ?? null;
}

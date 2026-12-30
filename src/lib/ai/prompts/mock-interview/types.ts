import type { Locale } from '../../../../i18n/locales';
export const COMPANY_TYPES = [
  'amazon',
  'apple',
  'aws',
  'bcg',
  'general',
  'google',
  'ibm',
  'linkedin',
  'loreal',
  'meta',
  'microsoft',
  'netflix',
  'revolut',
  'salesforce',
  'uber',
] as const;
export type CompanyType = (typeof COMPANY_TYPES)[number];
/** The app locale; kept under its old name for importers outside the AI prompts. */
export type SupportedLocale = Locale;

/**
 * How an answer is evaluated. Behavioral answers are read as STAR stories; a
 * case answer is judged on its framework, analysis and recommendation; a
 * technical answer on correctness, trade-offs and communication.
 */
export type QuestionType = 'behavioral' | 'case' | 'technical';

export interface InterviewQuestion {
  id: string;
  question: string;
  category: string;
  suggestedTime: string;
  seniority?: ('junior' | 'senior' | 'people-manager' | 'ic')[];
  /** Absent means behavioral. */
  type?: QuestionType;
}

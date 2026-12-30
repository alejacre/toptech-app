import type { SeniorityLevel } from '../../../constants/form-options';
import type { CompanyType, InterviewQuestion } from './types';
import { BEHAVIORAL_QUESTIONS, EXTRA_QUESTIONS, type BankQuestion } from './question-bank';
import type { Locale } from '../../../../i18n/locales';

/** A bank question as the interview reads it, in one locale. */
function localizeQuestion(q: BankQuestion, locale: Locale): InterviewQuestion {
  const localized: InterviewQuestion = {
    id: q.id,
    question: q.question[locale],
    category: q.category[locale],
    suggestedTime: q.suggestedTime,
  };
  if (q.type) localized.type = q.type;
  return localized;
}

// ─── SENIORITY TAGS ──────────────────────────────────────────────────
// Questions not listed here are available to ALL seniority levels.
// Key = question ID (the same in every locale), value = applicable levels.

type SeniorityTag = 'junior' | 'senior' | 'people-manager' | 'ic';
const S: SeniorityTag[] = ['senior', 'people-manager', 'ic'];
const SP: SeniorityTag[] = ['senior', 'people-manager'];
const SI: SeniorityTag[] = ['senior', 'ic'];

const SENIORITY_TAGS: Record<string, SeniorityTag[]> = {
  // Amazon
  'amz-7': S, // Earn trust from skeptical stakeholder
  'amz-10': SP, // Hired or developed someone
  // Apple
  'apl-7': S, // Perfection vs shipping trade-offs
  // General
  'gen-7': S, // Influence stakeholders for buy-in
  // Google
  'ggl-5': S, // Scale solution to more users
  'ggl-7': SI, // Technical challenge trade-offs
  // Meta
  'met-2': S, // Bold strategic decision
  'met-8': S, // Decision affecting millions of users
  // Microsoft
  'msf-5': S, // Impact beyond the immediate project
  'msf-7': SP, // Mentored or developed a colleague
  'msf-8': S, // Balance multiple stakeholder needs
  // Salesforce
  'sfc-1': S, // Trust with difficult stakeholder
  // Netflix
  'nfx-5': S, // Company needs above team
  'nfx-8': S, // High autonomy critical project
  // AWS
  'aws-4': S, // Quick decision cloud migration
  'aws-6': S, // Customer problem not yet articulated
  'aws-9': S, // Think bigger cloud strategy
  'aws-10': S, // Built trust with skeptical stakeholder
  // BCG
  'bcg-3': SP, // Led team through uncertainty
  'bcg-4': S, // Persuaded senior person with data
  // IBM
  'ibm-6': S, // Multiple stakeholders conflicting needs
  'ibm-9': S, // Client technology transformation
  // LinkedIn
  'lkd-3': S, // Multi-stakeholder complex deal
  'lkd-6': S, // Most successful acquisition strategy
  // L'Oreal
  'lor-4': SP, // Mobilized team for challenging goal
  // Revolut
  'rev-5': S, // Full autonomy high-stakes project
  // Uber
  'ube-1': S, // Difficult relationship key stakeholder
  'ube-2': S, // Strategic short-term vs long-term
  'ube-8': SP, // Align multiple teams different incentives
  'ube-10': S, // Relationships during crisis
};

export function getQuestionsByCompany(
  company: CompanyType,
  locale: Locale = 'en',
  seniorityLevel?: SeniorityLevel,
): InterviewQuestion[] {
  const localize = (q: BankQuestion) => localizeQuestion(q, locale);
  const behavioral = (BEHAVIORAL_QUESTIONS[company] ?? BEHAVIORAL_QUESTIONS.general).map(localize);
  const extra = (EXTRA_QUESTIONS[company] ?? []).map(localize);

  if (!seniorityLevel) return [...behavioral, ...extra];

  const filtered = behavioral.filter((q) => {
    const levels = SENIORITY_TAGS[q.id];
    return !levels || levels.includes(seniorityLevel);
  });

  return [...(filtered.length >= 5 ? filtered : behavioral), ...extra];
}

/**
 * Form options for feature pages
 * Centralized to avoid hardcoding in components
 */

/** CV Roast brutality levels, mildest first: the form, the request schema and the prompt read this list. */
export const BRUTALITY_LEVELS = ['gentle', 'honest', 'brutal', 'savage'] as const;
export type BrutalityLevel = (typeof BRUTALITY_LEVELS)[number];

// Salary form options
export {
  CURRENCY_CODES,
  PAY_PERIODS,
  SALARY_COUNTRY_CODES,
  type CurrencyCode,
  type PayPeriod,
  type SalaryCountryCode,
} from '../salary/config';

export type ExperienceValue = '1' | '4' | '7' | '12';
export const EXPERIENCE_VALUES: ExperienceValue[] = ['1', '4', '7', '12'];
export const EXPERIENCE_KEY_MAP: Record<ExperienceValue, string> = {
  '1': '0-2',
  '4': '3-5',
  '7': '6-10',
  '12': '10+',
};

export const LEVEL_VALUES = ['junior', 'mid', 'senior', 'staff', 'manager', 'principal', 'director'] as const;
export type LevelValue = (typeof LEVEL_VALUES)[number];

export const WORK_MODE_VALUES = ['remote', 'hybrid', 'onsite'] as const;

// Mock Interview seniority levels
export type SeniorityLevel = 'junior' | 'senior' | 'people-manager' | 'ic';
export const SENIORITY_VALUES: SeniorityLevel[] = ['junior', 'senior', 'people-manager', 'ic'];

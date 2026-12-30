import type { SeniorityLevel } from '../../../constants/form-options';

/**
 * Point ceilings of the four pillars in the legacy per-answer analysis, by
 * seniority. History still renders those reports with these maxima.
 */
const SCORE_MAXES: Record<SeniorityLevel, { content: number; structure: number; impact: number; fit: number }> = {
  junior: { content: 35, structure: 25, impact: 15, fit: 25 },
  senior: { content: 40, structure: 25, impact: 20, fit: 15 },
  'people-manager': { content: 30, structure: 20, impact: 15, fit: 35 },
  ic: { content: 35, structure: 25, impact: 25, fit: 15 },
};

export function getScoreMaxes(seniorityLevel?: SeniorityLevel): {
  content: number;
  structure: number;
  impact: number;
  fit: number;
} {
  return SCORE_MAXES[seniorityLevel ?? 'senior'];
}

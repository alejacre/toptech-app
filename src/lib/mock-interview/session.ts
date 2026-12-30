/** Summary of a legacy question-by-question interview (read-only history). */
import { getScoreMaxes } from '@/lib/ai/prompts/mock-interview-prompts';
import type { SeniorityLevel } from '@/lib/constants/form-options';
import type { MockInterviewResponse } from '@/lib/types';

export type SessionDimension = 'content' | 'structure' | 'impact' | 'fit';

export interface SessionSummary {
  averageScore: number;
  /** Mean share of each dimension's maximum, 0-100. */
  dimensions: Record<SessionDimension, number>;
  strongest: SessionDimension;
  weakest: SessionDimension;
  /** Action items of the lowest-scoring answer: the next thing to practice. */
  focusActions: string[];
}

const DIMENSION_SCORE: Record<SessionDimension, (a: MockInterviewResponse) => number> = {
  content: (a) => a.contentAnalysis.score,
  structure: (a) => a.structureAnalysis.score,
  impact: (a) => a.impactAnalysis.score,
  fit: (a) => a.companyFitAnalysis.score,
};

/** Aggregate the analyzed answers of one interview; null until one exists. */
export function summarizeSession(
  answers: ReadonlyArray<{ analysis: MockInterviewResponse; seniorityLevel?: SeniorityLevel }>,
): SessionSummary | null {
  if (answers.length === 0) return null;

  const mean = (values: number[]) => Math.round(values.reduce((sum, v) => sum + v, 0) / values.length);
  const keys = Object.keys(DIMENSION_SCORE) as SessionDimension[];
  const dimensions = Object.fromEntries(
    keys.map((key) => [
      key,
      mean(
        answers.map(({ analysis, seniorityLevel }) => {
          const max = getScoreMaxes(seniorityLevel)[key];
          return max > 0 ? Math.min(100, (DIMENSION_SCORE[key](analysis) / max) * 100) : 0;
        }),
      ),
    ]),
  ) as Record<SessionDimension, number>;

  const byShare = [...keys].sort((a, b) => dimensions[b] - dimensions[a]);
  const lowest = answers.reduce((min, answer) =>
    answer.analysis.overallScore < min.analysis.overallScore ? answer : min,
  );

  return {
    averageScore: mean(answers.map(({ analysis }) => analysis.overallScore)),
    dimensions,
    strongest: byShare[0],
    weakest: byShare[byShare.length - 1],
    focusActions: lowest.analysis.actionItems.slice(0, 3),
  };
}

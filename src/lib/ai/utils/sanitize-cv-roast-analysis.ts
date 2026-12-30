import { asList } from './as-list';

/** The fields of a roast this sanitizer rewrites; see `CVRoastResponse`. */
interface CvRoastAnalysisShape {
  atsScore: { score: number; keywordsFound: unknown; keywordsMissing: unknown; formatIssues: unknown };
  overallScore: number;
  percentile: string;
  sixSecondVerdict: string;
  sections: unknown;
  hardTruths: unknown;
  quickWins: unknown;
  recruiterPerspective: string;
  methodologyScores?: unknown;
}

const METHODOLOGY_PILLARS = ['atsCompatibility', 'firstImpression', 'contentAchievements', 'professionalism'] as const;
type MethodologyScores = Record<(typeof METHODOLOGY_PILLARS)[number], number>;

/** The four pillar scores, or undefined unless every one is a finite number (`cvRoasts.analysis.methodologyScores`). */
function cleanMethodologyScores(value: unknown): MethodologyScores | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const scores = {} as MethodologyScores;
  for (const pillar of METHODOLOGY_PILLARS) {
    const score = record[pillar];
    if (typeof score !== 'number' || !Number.isFinite(score)) return undefined;
    scores[pillar] = score;
  }
  return scores;
}

type Section = { name: string; score: number; verdict: string; current?: string | null; rewrite?: string | null };
type QuickWin = { action: string; after: string; impact: string; title?: string | null; before?: string | null };

function cleanString(value: string | undefined | null): string {
  if (!value) return '';
  return value.replace(/\\"/g, '"').replace(/^"|"$/g, '');
}

/**
 * Normalize a roast to the persisted `cvRoasts.analysis` shape: stringified
 * arrays are parsed, stray escaped quotes removed, and absent optionals dropped
 * rather than sent as null.
 */
export function sanitizeCvRoastAnalysis<T extends CvRoastAnalysisShape>(analysis: T): T {
  const cleanArray = <T>(arr: unknown): T[] =>
    (asList(arr) as T[]).map((item: T) => (typeof item === 'string' ? (cleanString(item) as T) : item));

  const methodologyScores = cleanMethodologyScores(analysis.methodologyScores);
  const sanitized = {
    atsScore: {
      score: analysis.atsScore.score,
      keywordsFound: cleanArray<string>(analysis.atsScore.keywordsFound),
      keywordsMissing: cleanArray<string>(analysis.atsScore.keywordsMissing),
      formatIssues: cleanArray<string>(analysis.atsScore.formatIssues),
    },
    overallScore: analysis.overallScore,
    percentile: cleanString(analysis.percentile),
    sixSecondVerdict: cleanString(analysis.sixSecondVerdict),
    sections: (asList(analysis.sections) as Section[]).map((s) => ({
      name: cleanString(s.name),
      score: s.score,
      verdict: cleanString(s.verdict),
      ...(s.current != null && { current: cleanString(s.current) }),
      ...(s.rewrite != null && { rewrite: cleanString(s.rewrite) }),
    })),
    hardTruths: cleanArray<string>(analysis.hardTruths),
    quickWins: (asList(analysis.quickWins) as QuickWin[]).map((q) => ({
      action: cleanString(q.action),
      after: cleanString(q.after),
      impact: q.impact,
      ...(q.title != null && { title: cleanString(q.title) }),
      ...(q.before != null && { before: cleanString(q.before) }),
    })),
    recruiterPerspective: cleanString(analysis.recruiterPerspective),
    ...(methodologyScores !== undefined && { methodologyScores }),
  };
  // Same contract as before the move: the result is the roast minus any field
  // this sanitizer does not know, which is exactly what the save validator takes.
  return sanitized as unknown as T;
}

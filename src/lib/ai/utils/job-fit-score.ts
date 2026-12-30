/**
 * Dimension weights in overallScore: the one source the score derivation uses.
 * The Job Fit prompt (every locale) and tool state the same numbers in prose;
 * tests/unit/lib/ai/utils/job-fit-score.test.ts fails if they drift apart.
 */
export const JOB_FIT_WEIGHTS: Record<string, number> = {
  skills_match: 0.35,
  experience_fit: 0.3,
  growth_potential: 0.15,
  culture_alignment: 0.1,
  compensation_fit: 0.1,
};

export type JobFitRecommendation = 'strong_apply' | 'apply' | 'apply_with_caveats' | 'consider' | 'skip';

/** Recommendation bands, highest first: a score at or above `min` gets `recommendation`. */
export const JOB_FIT_BANDS: ReadonlyArray<{ recommendation: JobFitRecommendation; min: number }> = [
  { recommendation: 'strong_apply', min: 80 },
  { recommendation: 'apply', min: 65 },
  { recommendation: 'apply_with_caveats', min: 50 },
  { recommendation: 'consider', min: 35 },
  { recommendation: 'skip', min: -Infinity },
];

function recommendationForScore(score: number): JobFitRecommendation {
  return (JOB_FIT_BANDS.find((band) => score >= band.min) ?? JOB_FIT_BANDS[JOB_FIT_BANDS.length - 1]).recommendation;
}

interface JobFitScoreFields {
  overallScore: number;
  recommendation: string;
  dimensions: Array<{ key: string; score: number }>;
}

/**
 * Derive overallScore and recommendation from the dimensions instead of
 * trusting the model's arithmetic: the weighted average of the dimensions with
 * data (a -1 is excluded and the weights rescale), then the recommendation band
 * of that score. Without a CV (skills_match and experience_fit both -1) the
 * prompt fixes the recommendation to "consider". When no known dimension has
 * data the model's values are kept, since there is nothing to derive from.
 */
export function deriveJobFitScore<T extends JobFitScoreFields>(fit: T): T {
  const scored = new Map<string, number>();
  for (const dimension of fit.dimensions) {
    const weight = JOB_FIT_WEIGHTS[dimension.key];
    if (weight === undefined || scored.has(dimension.key)) continue;
    if (!Number.isFinite(dimension.score) || dimension.score === -1) continue;
    scored.set(dimension.key, Math.max(0, Math.min(100, dimension.score)));
  }
  if (scored.size === 0) return fit;

  let weighted = 0;
  let totalWeight = 0;
  for (const [key, score] of scored) {
    weighted += JOB_FIT_WEIGHTS[key] * score;
    totalWeight += JOB_FIT_WEIGHTS[key];
  }
  const overallScore = Math.round(weighted / totalWeight);
  const withoutCv = !scored.has('skills_match') && !scored.has('experience_fit');
  return { ...fit, overallScore, recommendation: withoutCv ? 'consider' : recommendationForScore(overallScore) };
}

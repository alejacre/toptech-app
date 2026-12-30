// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  AI_JOB_TYPES,
  FREE_PREVIEW_JOB_TYPES,
  featureForJobType,
  isAiJobType,
  isUseBilledFeature,
  jobTypesBilling,
} from '@/lib/constants/ai-job-types';
import type { FeatureKey } from '@/lib/constants/plan-limits';

const FEATURE_KEYS: FeatureKey[] = [
  'cvRoast',
  'salary',
  'linkedin',
  'mockInterview',
  'coverLetter',
  'resumeBuilder',
  'jobFit',
  'selfMapping',
];

describe('AI job types', () => {
  it('names the feature each job belongs to, billed or not', () => {
    expect(featureForJobType('cvRoast')).toBe('cvRoast');
    // A recompute belongs to Self Mapping (its analytics) but spends no use.
    expect(featureForJobType('selfMappingRefine')).toBe('selfMapping');
    expect(jobTypesBilling('selfMapping')).toEqual(['selfMapping']);
    expect(featureForJobType('onboardingProfile')).toBeUndefined();
    expect(featureForJobType('notAJobType')).toBeUndefined();
  });

  it('bills every Mi CV assist to resumeBuilder, except the free extraction', () => {
    expect(jobTypesBilling('resumeBuilder').sort()).toEqual(['resumeAssist', 'resumeBuilder', 'resumeQuestions']);
    expect(featureForJobType('resumeExtract')).toBe('resumeBuilder');
  });

  it('is not a job type for the minutes-metered mock interview', () => {
    expect(isAiJobType('mockInterview')).toBe(false);
    expect(isUseBilledFeature('mockInterview')).toBe(false);
    // Every other plan feature is spent by some job type.
    expect(FEATURE_KEYS.filter((feature) => !isUseBilledFeature(feature))).toEqual(['mockInterview']);
  });

  it('runs CV Roast and Brand Boost as the Free preview', () => {
    expect(FREE_PREVIEW_JOB_TYPES).toEqual(['cvRoast', 'linkedin']);
    expect(AI_JOB_TYPES).toEqual(expect.arrayContaining(FREE_PREVIEW_JOB_TYPES));
  });
});

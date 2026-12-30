// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { deriveJobFitScore, JOB_FIT_BANDS, JOB_FIT_WEIGHTS } from '@/lib/ai/utils/job-fit-score';
import { getJobFitSystemPrompt } from '@/lib/ai/prompts/job-fit-prompts';
import { JOB_FIT_TOOL } from '@/lib/ai/prompts/job-fit-tool';

const dims = (scores: Record<string, number>) => Object.entries(scores).map(([key, score]) => ({ key, score }));

describe('deriveJobFitScore', () => {
  it('replaces the model arithmetic with the weighted average and its band', () => {
    const fit = deriveJobFitScore({
      overallScore: 90,
      recommendation: 'strong_apply',
      dimensions: dims({
        skills_match: 60,
        experience_fit: 50,
        growth_potential: 70,
        culture_alignment: 80,
        compensation_fit: 40,
      }),
    });
    // 0.35*60 + 0.3*50 + 0.15*70 + 0.1*80 + 0.1*40 = 58.5
    expect(fit).toMatchObject({ overallScore: 59, recommendation: 'apply_with_caveats' });
  });

  it('excludes dimensions scored -1 and rescales the weights', () => {
    const fit = deriveJobFitScore({
      overallScore: 10,
      recommendation: 'skip',
      dimensions: dims({ skills_match: 80, experience_fit: 70, growth_potential: 60, compensation_fit: -1 }),
    });
    // (28 + 21 + 9) / 0.8 = 72.5
    expect(fit).toMatchObject({ overallScore: 73, recommendation: 'apply' });
  });

  it('recommends "consider" without a CV, whatever the other dimensions say', () => {
    const fit = deriveJobFitScore({
      overallScore: 90,
      recommendation: 'strong_apply',
      dimensions: dims({ skills_match: -1, experience_fit: -1, growth_potential: 90, culture_alignment: 90 }),
    });
    expect(fit).toMatchObject({ overallScore: 90, recommendation: 'consider' });
  });

  it('keeps the model values when no dimension has data', () => {
    const fit = { overallScore: 40, recommendation: 'consider', dimensions: dims({ skills_match: -1 }) };
    expect(deriveJobFitScore(fit)).toEqual(fit);
  });

  it('maps the band edges as the prompt defines them', () => {
    const recommendationAt = (score: number) =>
      deriveJobFitScore({
        overallScore: 0,
        recommendation: '',
        dimensions: dims({ skills_match: score, experience_fit: score }),
      }).recommendation;
    expect([80, 79, 65, 64, 50, 49, 35, 34].map(recommendationAt)).toEqual([
      'strong_apply',
      'apply',
      'apply',
      'apply_with_caveats',
      'apply_with_caveats',
      'consider',
      'consider',
      'skip',
    ]);
  });
});

describe('Job Fit prompt and tool state the weights and bands the score uses', () => {
  const percent = (key: string) => Math.round(JOB_FIT_WEIGHTS[key] * 100);
  /** "strong_apply 80+, apply 65-79, ..., skip <35", built from JOB_FIT_BANDS. */
  const bands = (separator: string) =>
    JOB_FIT_BANDS.map((band, index) => {
      const upper = index === 0 ? undefined : JOB_FIT_BANDS[index - 1].min - 1;
      const range =
        upper === undefined ? `${band.min}+` : band.min === -Infinity ? `<${upper + 1}` : `${band.min}-${upper}`;
      return `${band.recommendation}${separator}${range}`;
    }).join(', ');

  it('weights sum to 1', () => {
    expect(Object.values(JOB_FIT_WEIGHTS).reduce((sum, weight) => sum + weight, 0)).toBeCloseTo(1, 10);
  });

  it.each(['es', 'en', 'fr', 'it'] as const)('in the %s system prompt', (locale) => {
    const prompt = getJobFitSystemPrompt(locale);
    for (const key of Object.keys(JOB_FIT_WEIGHTS)) {
      expect(prompt).toMatch(new RegExp(`- ${key} \\(${percent(key)}\\s?%\\)`));
    }
    expect(prompt).toContain(bands(' '));
  });

  it('in the tool definition', () => {
    const { properties } = JOB_FIT_TOOL.input_schema;
    for (const key of Object.keys(JOB_FIT_WEIGHTS)) {
      expect(JOB_FIT_TOOL.description).toContain(`${key} ${percent(key)}%`);
    }
    expect(properties.recommendation.description).toBe(bands(': '));
    expect(properties.recommendation.enum).toEqual(JOB_FIT_BANDS.map((band) => band.recommendation));
    expect(properties.dimensions.items.properties.key.enum.slice().sort()).toEqual(Object.keys(JOB_FIT_WEIGHTS).sort());
  });
});

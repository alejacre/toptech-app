// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { sanitizeCvRoastAnalysis } from '@/lib/ai/utils/sanitize-cv-roast-analysis';

const BASE = {
  atsScore: { score: 62, keywordsFound: ['python'], keywordsMissing: [], formatIssues: [] },
  overallScore: 55,
  percentile: 'needs_improvement',
  sixSecondVerdict: 'Verdict.',
  sections: [],
  hardTruths: [],
  quickWins: [],
  recruiterPerspective: 'Perspective.',
};

describe('sanitizeCvRoastAnalysis methodologyScores', () => {
  it('keeps valid pillar scores', () => {
    const methodologyScores = {
      atsCompatibility: 15,
      firstImpression: 12,
      contentAchievements: 18,
      professionalism: 10,
    };

    expect(sanitizeCvRoastAnalysis({ ...BASE, methodologyScores })).toMatchObject({ methodologyScores });
  });

  it('drops pillar scores with a missing or non-numeric pillar', () => {
    const missing = sanitizeCvRoastAnalysis({
      ...BASE,
      methodologyScores: { atsCompatibility: 15, firstImpression: 12, contentAchievements: 18 },
    });
    const wrongType = sanitizeCvRoastAnalysis({
      ...BASE,
      methodologyScores: { atsCompatibility: '15', firstImpression: 12, contentAchievements: 18, professionalism: 10 },
    });

    expect(missing).not.toHaveProperty('methodologyScores');
    expect(wrongType).not.toHaveProperty('methodologyScores');
  });

  it('strips unknown keys inside the pillar object', () => {
    const result = sanitizeCvRoastAnalysis({
      ...BASE,
      methodologyScores: {
        atsCompatibility: 15,
        firstImpression: 12,
        contentAchievements: 18,
        professionalism: 10,
        extra: 4,
      },
    });

    expect(result.methodologyScores).toEqual({
      atsCompatibility: 15,
      firstImpression: 12,
      contentAchievements: 18,
      professionalism: 10,
    });
  });
});

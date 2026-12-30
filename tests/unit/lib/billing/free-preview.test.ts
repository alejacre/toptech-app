// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  FREE_PREVIEW_BRAND_BOOST_PRIORITIES,
  FREE_PREVIEW_CV_ROAST_REWRITES,
  truncateForFreePreview,
} from '@/lib/billing/free-preview';

const roast = {
  atsScore: { score: 61, keywordsFound: ['SQL'], keywordsMissing: ['A/B testing'], formatIssues: ['Tablas'] },
  overallScore: 49,
  percentile: 'Bottom 40%',
  sixSecondVerdict: 'Veredicto',
  sections: [
    { name: 'Perfil', score: 4, verdict: 'Genérico', current: 'Me gusta aprender', rewrite: 'R-perfil' },
    { name: 'Experiencia', score: 5, verdict: 'Sin cifras', current: 'Hacía informes', rewrite: 'R-exp' },
    { name: 'Formación', score: 7, verdict: 'Correcta' },
  ],
  hardTruths: ['Verdad 1', 'Verdad 2'],
  quickWins: [
    { title: 'QW1', action: 'A1', before: 'B1', after: 'R-qw1', impact: 'critical' },
    { title: 'QW2', action: 'A2', before: 'B2', after: 'R-qw2', impact: 'high' },
  ],
  recruiterPerspective: 'Perspectiva',
};

const linkedin = {
  overallScore: 58,
  sevenSecondVerdict: 'Veredicto LinkedIn',
  subscores: { firstImpression: 50, recruiterAppeal: 60, keywordOptimization: 40 },
  sections: [{ name: 'Titular', score: 5, goods: ['g'], issues: ['i'], suggestions: ['s'] }],
  keywordAnalysis: { found: ['SQL'], missing: ['Python'], tip: 'Tip' },
  headlineSuggestions: ['H1'],
  quickWins: [
    { action: 'P1', time: '5 min', impact: 'high' },
    { action: 'P2', time: '10 min', impact: 'high' },
    { action: 'P3', time: '15 min', impact: 'medium' },
    { action: 'P4', time: '20 min', impact: 'medium' },
    { action: 'P5', time: '30 min', impact: 'low' },
  ],
  visualAnalysis: {
    bannerScore: 1,
    bannerFeedback: 'b',
    photoScore: 2,
    photoFeedback: 'p',
    visualCoherence: 3,
    visualTip: 't',
  },
  keywordDensity: { roleKeywords: [], industryKeywords: [], overallDensityScore: 3, recommendations: ['r'] },
  benchmarks: { vsIndustryAverage: 'below', vsTopPerformers: 'gaps', strengths: ['s'], gaps: ['g'] },
  rewrites: { headlines: ['H1'], about: 'About', experience: [{ role: 'r', company: 'c', rewrite: 'x' }] },
  networkingTips: ['n'],
};

describe('free preview of CV Roast', () => {
  it('keeps the full score and every problem, but only the first three rewrites', () => {
    const { result, freePreview } = truncateForFreePreview('cvRoast', roast);
    expect(FREE_PREVIEW_CV_ROAST_REWRITES).toBe(3);
    expect(result.overallScore).toBe(49);
    expect(result.atsScore).toEqual(roast.atsScore);
    expect(result.hardTruths).toEqual(roast.hardTruths);
    expect(result.recruiterPerspective).toBe('Perspectiva');
    // Quick wins come first on the page, so they get the visible rewrites first.
    expect((result.quickWins as typeof roast.quickWins).map((q) => q.after)).toEqual(['R-qw1', 'R-qw2']);
    const sections = result.sections as typeof roast.sections;
    expect(sections.map((s) => s.verdict)).toEqual(['Genérico', 'Sin cifras', 'Correcta']);
    expect(sections[0].rewrite).toBe('R-perfil');
    expect(sections[1]).not.toHaveProperty('rewrite');
    expect(freePreview).toEqual({ lockedCount: 1, lockedQuickWins: [], lockedSections: [1] });
  });

  it('never lets a locked rewrite text through anywhere in the result', () => {
    const { result } = truncateForFreePreview('cvRoast', roast);
    expect(JSON.stringify(result)).not.toContain('R-exp');
  });

  it('blanks the quick-win rewrites past the third', () => {
    const many = {
      ...roast,
      sections: [],
      quickWins: Array.from({ length: 5 }, (_, i) => ({ action: `A${i}`, after: `R${i}`, impact: 'high' })),
    };
    const { result, freePreview } = truncateForFreePreview('cvRoast', many);
    expect((result.quickWins as { after: string }[]).map((q) => q.after)).toEqual(['R0', 'R1', 'R2', '', '']);
    expect((result.quickWins as { action: string }[]).map((q) => q.action)).toEqual(['A0', 'A1', 'A2', 'A3', 'A4']);
    expect(freePreview).toEqual({ lockedCount: 2, lockedQuickWins: [3, 4], lockedSections: [] });
  });

  it('locks nothing when the roast has three rewrites or fewer', () => {
    const small = { ...roast, sections: [roast.sections[2]] };
    expect(truncateForFreePreview('cvRoast', small).freePreview).toMatchObject({ lockedCount: 0 });
  });
});

describe('free preview of Brand Boost', () => {
  it('keeps the score and the top three priorities and drops everything else', () => {
    const { result, freePreview } = truncateForFreePreview('linkedin', linkedin);
    expect(FREE_PREVIEW_BRAND_BOOST_PRIORITIES).toBe(3);
    expect(result.overallScore).toBe(58);
    expect(result.subscores).toEqual(linkedin.subscores);
    expect((result.quickWins as { action: string }[]).map((q) => q.action)).toEqual(['P1', 'P2', 'P3']);
    expect(result.sevenSecondVerdict).toBe('');
    expect(result.sections).toEqual([]);
    expect(result.keywordAnalysis).toEqual({ found: [], missing: [], tip: '' });
    expect(result.headlineSuggestions).toEqual([]);
    for (const key of ['visualAnalysis', 'keywordDensity', 'benchmarks', 'rewrites', 'networkingTips']) {
      expect(result).not.toHaveProperty(key);
    }
    // Two hidden priorities plus the locked sections of the report.
    expect(freePreview).toEqual({ lockedCount: 2 });
  });

  it('never lets locked text through', () => {
    const json = JSON.stringify(truncateForFreePreview('linkedin', linkedin).result);
    for (const hidden of ['Veredicto LinkedIn', 'P4', 'P5', 'About', 'Python', 'Tip', 'H1']) {
      expect(json).not.toContain(hidden);
    }
  });
});

describe('lists sent as JSON text', () => {
  it('parses them like the savers do, so the free user still gets three rewrites', () => {
    const { result, freePreview } = truncateForFreePreview('cvRoast', {
      ...roast,
      quickWins: JSON.stringify(roast.quickWins),
      sections: JSON.stringify(roast.sections),
    });
    expect((result.quickWins as unknown[]).length).toBe(2);
    expect(freePreview).toMatchObject({ lockedCount: 1, lockedSections: [1] });
  });
});

describe('other job types', () => {
  it('passes any other result through untouched', () => {
    const salary = { range: { min: 1, max: 2 } };
    expect(truncateForFreePreview('salary', salary)).toEqual({ result: salary });
  });
});

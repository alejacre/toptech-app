// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { missingLinkedInFields, sanitizeLinkedInAnalysis } from '@/lib/ai/utils/sanitize-linkedin-analysis';

/** Most cases here test shaping, not the image gate, so they declare images present. */
const WITH_IMAGES = { hasImages: true } as const;

/**
 * Unit coverage for the shape sanitizer. The end-to-end guarantee that this
 * output actually satisfies the Convex validator lives in the real-handler
 * suite (tests/unit/convex/linkedinReviews-save.test.ts).
 */
describe('sanitizeLinkedInAnalysis', () => {
  const minimal = {
    overallScore: 60,
    sevenSecondVerdict: 'x',
    subscores: { firstImpression: 1, recruiterAppeal: 1, keywordOptimization: 1 },
    sections: [{ name: 'H', score: 1, goods: ['g'], issues: ['i'], suggestions: ['s'] }],
    keywordAnalysis: { found: ['a'], missing: ['b'], tip: 't' },
    headlineSuggestions: ['h1'],
    quickWins: [{ action: 'a', time: '2 min', impact: 'HIGH' }],
  };

  it('keeps networking tips as strings and omits the key when there are none', () => {
    const withTips = sanitizeLinkedInAnalysis({ ...minimal, networkingTips: ['a', null, 'b'] }, WITH_IMAGES);
    expect(withTips.networkingTips).toEqual(['a', 'b']);
    const without = sanitizeLinkedInAnalysis({ ...minimal, networkingTips: null }, WITH_IMAGES);
    expect('networkingTips' in without).toBe(false);
  });

  it('drops null in optional section.current (the observed regression)', () => {
    const out = sanitizeLinkedInAnalysis(
      {
        ...minimal,
        sections: [{ ...minimal.sections[0], current: null }],
      },
      WITH_IMAGES,
    );
    expect('current' in (out.sections as Record<string, unknown>[])[0]).toBe(false);
  });

  it('keeps a real section.current string', () => {
    const out = sanitizeLinkedInAnalysis(
      {
        ...minimal,
        sections: [{ ...minimal.sections[0], current: 'Software Engineer' }],
      },
      WITH_IMAGES,
    );
    expect((out.sections as Record<string, unknown>[])[0].current).toBe('Software Engineer');
  });

  it('strips extra LLM keys at every nesting level', () => {
    const out = sanitizeLinkedInAnalysis(
      {
        ...minimal,
        unexpectedTopLevel: 'x',
        subscores: { ...minimal.subscores, bogus: 9 },
        sections: [{ ...minimal.sections[0], extraLLMKey: 'oops' }],
        quickWins: [{ action: 'a', time: '2 min', impact: 'HIGH', priority: 1 }],
      },
      WITH_IMAGES,
    );
    expect('unexpectedTopLevel' in out).toBe(false);
    expect('bogus' in (out.subscores as Record<string, unknown>)).toBe(false);
    expect('extraLLMKey' in (out.sections as Record<string, unknown>[])[0]).toBe(false);
    expect('priority' in (out.quickWins as Record<string, unknown>[])[0]).toBe(false);
  });

  it('omits optional blocks entirely when absent', () => {
    const out = sanitizeLinkedInAnalysis(minimal, WITH_IMAGES);
    expect('visualAnalysis' in out).toBe(false);
    expect('benchmarks' in out).toBe(false);
    expect('rewrites' in out).toBe(false);
    expect('keywordDensity' in out).toBe(false);
  });

  it('shapes optional blocks and drops their extra keys when present', () => {
    const out = sanitizeLinkedInAnalysis(
      {
        ...minimal,
        visualAnalysis: {
          bannerScore: 1,
          bannerFeedback: 'b',
          photoScore: 1,
          photoFeedback: 'p',
          visualCoherence: 1,
          visualTip: 't',
          extra: 'drop me',
        },
        rewrites: { headlines: ['h'], about: 'a', experience: [{ role: 'r', company: 'c', rewrite: 'w', extra: 1 }] },
        benchmarks: { vsIndustryAverage: 'above', vsTopPerformers: 'gaps', strengths: ['s'], gaps: ['g'] },
      },
      WITH_IMAGES,
    );
    expect('extra' in (out.visualAnalysis as Record<string, unknown>)).toBe(false);
    expect('extra' in (out.rewrites as { experience: Record<string, unknown>[] }).experience[0]).toBe(false);
    expect(out.benchmarks).toEqual({
      vsIndustryAverage: 'above',
      vsTopPerformers: 'gaps',
      strengths: ['s'],
      gaps: ['g'],
    });
  });

  it('coerces missing scalars to safe defaults instead of emitting null', () => {
    const out = sanitizeLinkedInAnalysis({ sections: [], quickWins: [], headlineSuggestions: [] }, WITH_IMAGES);
    expect(out.overallScore).toBe(0);
    expect(out.sevenSecondVerdict).toBe('');
    expect(out.keywordAnalysis).toEqual({ found: [], missing: [], tip: '' });
  });

  it('tolerates non-object input', () => {
    expect(() => sanitizeLinkedInAnalysis(null, WITH_IMAGES)).not.toThrow();
    expect(() => sanitizeLinkedInAnalysis(undefined, WITH_IMAGES)).not.toThrow();
  });

  describe('visual analysis is only kept when an image was actually sent', () => {
    const withVisual = {
      visualAnalysis: {
        bannerScore: 70,
        bannerFeedback: 'El banner refuerza el nicho.',
        photoScore: 80,
        photoFeedback: 'Foto profesional y reciente.',
        visualCoherence: 75,
        visualTip: 'Alinea los colores del banner con la foto.',
      },
    };

    it('drops it when no image was sent, however complete the block looks', () => {
      // Measured, not hypothetical: on a text-only profile gpt-5.6-luna returned
      // a full visual verdict on three of three calls and gpt-5.6-terra on one of
      // three. Nothing in the payload marks it as invented, so the request has to
      // be the one to reject it.
      const out = sanitizeLinkedInAnalysis(withVisual, { hasImages: false });

      expect('visualAnalysis' in out).toBe(false);
    });

    it('keeps it when an image was sent', () => {
      const out = sanitizeLinkedInAnalysis(withVisual, { hasImages: true });

      expect(out.visualAnalysis).toMatchObject({ bannerScore: 70, photoScore: 80 });
    });

    it('still omits it when an image was sent but the model returned nothing', () => {
      const out = sanitizeLinkedInAnalysis({}, { hasImages: true });

      expect('visualAnalysis' in out).toBe(false);
    });

    it('leaves every other optional block alone when images are absent', () => {
      const out = sanitizeLinkedInAnalysis(
        {
          ...withVisual,
          keywordDensity: {
            roleKeywords: [{ keyword: 'dbt', count: 2, density: 1.5 }],
            industryKeywords: [],
            overallDensityScore: 40,
            recommendations: ['Añade dbt al titular.'],
          },
        },
        { hasImages: false },
      );

      expect('visualAnalysis' in out).toBe(false);
      expect(out.keywordDensity).toMatchObject({ overallDensityScore: 40 });
    });
  });

  it('drops photo and banner sections when no image was sent, and keeps them when one was', () => {
    const raw = {
      sections: [
        { name: 'Headline', score: 50, goods: [], issues: [], suggestions: [] },
        { name: 'Foto de perfil', score: 30, goods: [], issues: [], suggestions: [] },
        { name: 'Banner', score: 20, goods: [], issues: [], suggestions: [] },
        { name: 'Foto y banner', score: 20, goods: [], issues: [], suggestions: [] },
        { name: 'Photo & Banner', score: 20, goods: [], issues: [], suggestions: [] },
        { name: 'About', score: 55, goods: [], issues: [], suggestions: [] },
        { name: 'Headline & Photo', score: 40, goods: [], issues: [], suggestions: [] },
        { name: 'Top card (photo, headline)', score: 45, goods: [], issues: [], suggestions: [] },
      ],
    };
    const names = (hasImages: boolean) =>
      (sanitizeLinkedInAnalysis(raw, { hasImages }).sections as Array<{ name: string }>).map((s) => s.name);
    expect(names(false)).toEqual(['Headline', 'About', 'Headline & Photo', 'Top card (photo, headline)']);
    expect(names(true)).toEqual([
      'Headline',
      'Foto de perfil',
      'Banner',
      'Foto y banner',
      'Photo & Banner',
      'About',
      'Headline & Photo',
      'Top card (photo, headline)',
    ]);
  });
});

describe('missingLinkedInFields', () => {
  const complete = {
    overallScore: 70,
    sevenSecondVerdict: 'Claro',
    subscores: { firstImpression: 60, recruiterAppeal: 70, keywordOptimization: '65' },
    sections: [{ name: 'Headline', score: 50 }],
  };

  it('accepts a payload with every required field, a numeric string score included', () => {
    expect(missingLinkedInFields(complete, WITH_IMAGES)).toEqual([]);
  });

  it('lists every required field an empty payload lacks', () => {
    expect(missingLinkedInFields({}, WITH_IMAGES)).toEqual([
      'overallScore',
      'sevenSecondVerdict',
      'subscores.firstImpression',
      'subscores.recruiterAppeal',
      'subscores.keywordOptimization',
      'sections',
    ]);
  });

  it('flags blank verdicts and sections without a name or score', () => {
    expect(
      missingLinkedInFields(
        { ...complete, sevenSecondVerdict: '  ', sections: [{ name: '', score: null }] },
        WITH_IMAGES,
      ),
    ).toEqual(['sevenSecondVerdict', 'sections[0].name', 'sections[0].score']);
  });

  it('does not count the photo sections dropped for a text-only request', () => {
    const photoOnly = { ...complete, sections: [{ name: 'Foto y banner', score: 40 }] };
    expect(missingLinkedInFields(photoOnly, { hasImages: false })).toEqual(['sections']);
    expect(missingLinkedInFields(photoOnly, WITH_IMAGES)).toEqual([]);
  });
});

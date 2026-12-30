// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ROAST_LOCALE, getRoastSystemPrompt, getRoastUserPrompt } from '@/lib/ai/prompts/cv-roast-prompts';
import { buildCVRoastJobParams } from '@/lib/ai/client';
import { LOCALES, type Locale } from '@/i18n/locales';
import { getSalarySystemPrompt } from '@/lib/ai/prompts/salary-prompts';
import { LINKEDIN_LOCALE, getLinkedInSystemPrompt } from '@/lib/ai/prompts/linkedin-prompts';
import { getCoverLetterSystemPrompt, getCoverLetterUserPrompt } from '@/lib/ai/prompts/cover-letter-prompts';
import { JOB_FIT_RESPONSE_LANGUAGE, getJobFitSystemPrompt } from '@/lib/ai/prompts/job-fit-prompts';
import {
  ONBOARDING_LOCALE,
  getOnboardingFollowUpSystemPrompt,
  getOnboardingProfileSystemPrompt,
} from '@/lib/ai/prompts/onboarding-prompts';
import { PROMPT_LANGUAGE_NAME } from '@/lib/utils/locale';
import { routing } from '@/i18n/routing';
import { getQuestionsByCompany } from '@/lib/ai/prompts/mock-interview-prompts';
import { COMPANY_TYPES } from '@/lib/ai/prompts/mock-interview/types';

/**
 * Extract markdown headings (## ...) from a prompt string.
 */
function extractHeadings(prompt: string): string[] {
  return prompt
    .split('\n')
    .filter((line) => /^#{1,4}\s/.test(line))
    .map((line) =>
      line
        .replace(/^#+\s*/, '')
        .trim()
        .toLowerCase(),
    );
}

/**
 * Count numbered rules (lines starting with a digit followed by a dot).
 */
function countRules(prompt: string): number {
  return prompt.split('\n').filter((line) => /^\d+\.\s/.test(line.trim())).length;
}

/**
 * The prompt with every per-locale value replaced by its key, longest first.
 * Two locales' masked prompts are equal only when the instructions around the
 * locale data are identical, which is what single-language prompts guarantee.
 */
function maskValues(prompt: string, values: ReadonlyArray<readonly [string, unknown]>): string {
  return values
    .filter((entry): entry is readonly [string, string] => typeof entry[1] === 'string' && entry[1] !== '')
    .slice()
    .sort(([, a], [, b]) => b.length - a.length)
    .reduce((text, [key, value]) => text.split(value).join(`<<${key}>>`), prompt);
}

describe('Prompt ES/EN parity', () => {
  // ─── CV Roast ──────────────────────────────────────────────────────
  // One English instruction set for every locale plus a small per-locale record
  // (`ROAST_LOCALE`). These checks guard what the four translated copies used to
  // drift on: fr had lost the anti-fabrication, date and quickWins rules once,
  // and fr/it later lost the career-changer rules.
  describe('CV Roast prompts', () => {
    const brutalityLevels = ['gentle', 'honest', 'brutal', 'savage'] as const;
    const variants = ['classic', 'coaching'] as const;
    const visuals = [
      { hasImage: false, isScannedPdf: false },
      { hasImage: true, isScannedPdf: false },
      { hasImage: true, isScannedPdf: true },
    ];
    const getDate = () => '2025-01-15';
    const locales = LOCALES;

    /** The prompt with every per-locale value replaced by its key: what must be identical everywhere. */
    function instructionsOnly(
      prompt: string,
      locale: Locale,
      variant: (typeof variants)[number],
      level: (typeof brutalityLevels)[number],
    ): string {
      const { voice, brutality, ...rest } = ROAST_LOCALE[locale];
      const values = [
        // Only the voice and tone this prompt uses: fr and it state the same voice for both variants.
        ['voice', voice[variant]] as const,
        ['tone', brutality[level].tone] as const,
        // The language name only where it is a parameter: "English" also appears in fixed text.
        ['language', `analysis field in ${PROMPT_LANGUAGE_NAME[locale]},`] as const,
        ['feedbackLanguage', `feedback is in ${PROMPT_LANGUAGE_NAME[locale]}.`] as const,
        ...Object.entries(rest).flatMap(([key, value]) =>
          typeof value === 'string'
            ? [[key, value] as const]
            : Object.entries(value as Record<string, string>).map(([sub, v]) => [`${key}.${sub}`, v] as const),
        ),
      ];
      return maskValues(prompt, values);
    }

    it('has complete, distinct locale data for every shipped locale', () => {
      expect(Object.keys(ROAST_LOCALE).sort()).toEqual([...LOCALES].sort());
      for (const locale of locales) {
        const data = ROAST_LOCALE[locale];
        const { brutality, ...rest } = data;
        for (const [key, value] of Object.entries(rest)) {
          const leaves = typeof value === 'string' ? [value] : Object.values(value as Record<string, string>);
          for (const leaf of leaves) expect(leaf.trim(), `${locale}.${key}`).not.toBe('');
        }
        for (const level of brutalityLevels) {
          expect(brutality[level].tone.trim(), `${locale}.${level}.tone`).not.toBe('');
          expect(brutality[level].intensity.trim(), `${locale}.${level}.intensity`).not.toBe('');
        }
      }
      // The codec decodes the locale from the first line, so it must be unique per locale.
      expect(new Set(locales.map((l) => ROAST_LOCALE[l].outputLanguage)).size).toBe(locales.length);
      expect(new Set(locales.map((l) => ROAST_LOCALE[l].languageReminder)).size).toBe(locales.length);
      expect(new Set(locales.map((l) => ROAST_LOCALE[l].prioritiesLabel)).size).toBe(locales.length);
    });

    for (const level of brutalityLevels) {
      for (const variant of variants) {
        it(`getRoastSystemPrompt(${level}, ${variant}) gives every locale the same instructions`, () => {
          for (const visual of visuals) {
            const build = (locale: Locale) =>
              getRoastSystemPrompt({ locale, level, variant, currentDate: getDate(), ...visual });
            const reference = instructionsOnly(build('en'), 'en', variant, level);
            for (const locale of locales) {
              const prompt = build(locale);
              expect(prompt.startsWith(ROAST_LOCALE[locale].outputLanguage), `${locale} first line`).toBe(true);
              expect(instructionsOnly(prompt, locale, variant, level), `${locale} ${JSON.stringify(visual)}`).toBe(
                reference,
              );
              expect(extractHeadings(prompt), `${locale} headings`).toEqual(extractHeadings(build('en')));
              expect(countRules(prompt), `${locale} rules`).toBe(countRules(build('en')));
            }
          }
        });
      }
    }

    it('keeps the old tone of each level per locale: es/en as before, fr/it milder', () => {
      const intensity = (locale: Locale, level: (typeof brutalityLevels)[number]) =>
        ROAST_LOCALE[locale].brutality[level].intensity;
      expect(intensity('es', 'savage')).toContain('Make it viral');
      expect(intensity('en', 'savage')).toBe(intensity('es', 'savage'));
      for (const locale of ['fr', 'it'] as const) {
        expect(intensity(locale, 'savage'), locale).not.toContain('viral');
        expect(intensity(locale, 'brutal'), locale).toContain('hard but fair');
        expect(intensity(locale, 'honest'), locale).toContain('respectful');
      }
      // Each gentle persona as its old prompt had it: it shared es/en's, fr had its own mentor.
      const tone = (locale: Locale) => ROAST_LOCALE[locale].brutality.gentle.tone;
      expect(tone('it')).toBe(tone('es'));
      expect(tone('en')).toBe(tone('es'));
      expect(tone('fr')).toBe('a supportive mentor who gives constructive feedback');
      expect(intensity('it', 'gentle')).toBe(intensity('fr', 'gentle'));
    });

    it('restates what the old translations carried in every locale', () => {
      for (const locale of locales) {
        const text = getRoastSystemPrompt({ locale, level: 'brutal', currentDate: getDate() });
        const scanned = getRoastSystemPrompt({
          locale,
          level: 'brutal',
          currentDate: getDate(),
          hasImage: true,
          isScannedPdf: true,
        });
        expect(text, locale).toContain('no complex tables or columns');
        expect(text, locale).toContain('under 30 minutes');
        expect(text, locale).toContain('Hard truths are direct but constructive');
        expect(text, locale).toContain('quote the exact CV lines');
        expect(text, locale).toContain('resume format, ATS expectations and the cultural differences');
        expect(text, locale).toContain(`Write every analysis field in ${PROMPT_LANGUAGE_NAME[locale]}`);
        expect(scanned, locale).toContain('ATS systems struggle to read scanned PDFs');
        expect(scanned, locale).toContain('native digital format');
        expect(text, locale).toContain('give detailed, actionable feedback');
        expect(text, locale).toContain('the visual layout cannot be evaluated without an image');
        expect(scanned, locale).toContain('If the scan quality hurts legibility');
      }
    });

    it('states the copy-ready grounding rules in every locale', () => {
      for (const locale of locales) {
        const prompt = getRoastSystemPrompt({ locale: locale, level: 'brutal', currentDate: getDate() });
        // The gate checks rewrite/after against the CV, so every locale must say so.
        expect(prompt, `${locale} names the copy-ready fields`).toMatch(/rewrite/u);
        expect(prompt, `${locale} binds dates to the verified set`).toContain('<VERIFIED_DATE_FACTS>');
        expect(prompt, `${locale} names an invented acronym`).toMatch(/REST/u);
        expect(prompt, `${locale} keeps the career-changer rules`).toContain('## CAREER CHANGERS');
        expect(prompt, `${locale} names its own CV sections`).toContain(ROAST_LOCALE[locale].sectionNames);
      }
    });

    it('gives every locale the same user prompt apart from its closing language line', () => {
      for (const options of [
        { cvContent: 'test cv', level: 'brutal' as const },
        { cvContent: '[SCANNED_PDF]', level: 'honest' as const, isScannedPdf: true, hasImage: true },
        { cvContent: 'test cv', level: 'savage' as const, targetRole: 'Data Analyst', totalPages: 3, hasImage: true },
        { cvContent: 'test cv', level: 'gentle' as const, company: 'Acme', jobDescription: 'SQL and Python' },
      ]) {
        const body = (locale: Locale) => {
          const user = getRoastUserPrompt({ ...options, locale });
          expect(user.endsWith(`\n\n${ROAST_LOCALE[locale].languageReminder}`), `${locale} last line`).toBe(true);
          // Each locale keeps its own old intensity per level (fr/it were milder).
          return maskValues(user.slice(0, -ROAST_LOCALE[locale].languageReminder.length), [
            ['intensity', ROAST_LOCALE[locale].brutality[options.level].intensity],
          ]);
        };
        for (const locale of locales) expect(body(locale), locale).toBe(body('en'));
      }
    });

    it('sends the same tool schema in every locale', () => {
      const tool = (locale: Locale) =>
        buildCVRoastJobParams({ cvContent: 'Data Analyst 2020-2024', brutalityLevel: 'honest', locale }).toolDefinition;
      for (const locale of locales) expect(tool(locale), locale).toBe(tool('en'));
    });

    it.each(['es', 'en', 'fr', 'it'] as const)(
      'never instructs the model to introduce placeholders in copy-ready roast output for %s',
      (locale) => {
        const system = getRoastSystemPrompt({ locale: locale, level: 'brutal', currentDate: getDate() });
        const user = getRoastUserPrompt({ cvContent: 'test cv', level: 'brutal', locale: locale });

        expect(`${system}\n${user}`).not.toMatch(/\[(?:X%?|Y%?|X€|\$X)\]/u);
        expect(`${system}\n${user}`).toMatch(/never (?:add|include|introduce)/iu);
      },
    );
  });

  // ─── Salary ────────────────────────────────────────────────────────
  describe('Salary prompts', () => {
    it.each(['es', 'en', 'fr', 'it'] as const)('keeps the same contract structure for %s', (locale) => {
      const reference = getSalarySystemPrompt('en');
      const prompt = getSalarySystemPrompt(locale);

      expect(extractHeadings(prompt).length).toBe(extractHeadings(reference).length);
      expect(countRules(prompt)).toBe(countRules(reference));
      expect(prompt).toContain('countryCode');
      expect(prompt).toContain('currencyCode');
      expect(prompt).toContain('payPeriod');
      expect(prompt).toContain('baseRange');
      expect(prompt).toContain('totalCompRange');
      expect(prompt).not.toContain('20,000');
      expect(prompt).not.toContain('Amazon (non-AWS) Spain');
    });
  });

  // ─── LinkedIn ──────────────────────────────────────────────────────
  describe('LinkedIn prompts', () => {
    const configs = [
      { includeVisualAnalysis: false, screenshotOnly: false },
      { includeVisualAnalysis: true, screenshotOnly: false },
      { includeVisualAnalysis: true, screenshotOnly: true },
    ];

    for (const config of configs) {
      const label = `visual=${config.includeVisualAnalysis}, screenshot=${config.screenshotOnly}`;

      it(`getLinkedInSystemPrompt(${label}) has same heading count for ES and EN`, () => {
        const es = getLinkedInSystemPrompt(config, 'es');
        const en = getLinkedInSystemPrompt(config, 'en');
        const esHeadings = extractHeadings(es);
        const enHeadings = extractHeadings(en);
        expect(esHeadings.length).toBe(enHeadings.length);
      });

      it(`getLinkedInSystemPrompt(${label}) has same rule count for ES and EN`, () => {
        const es = getLinkedInSystemPrompt(config, 'es');
        const en = getLinkedInSystemPrompt(config, 'en');
        expect(countRules(es)).toBe(countRules(en));
      });

      // fr used its own weights and it fell through to the Spanish prompt.
      it(`getLinkedInSystemPrompt(${label}) gives fr and it their own prompt with the same structure`, () => {
        const es = getLinkedInSystemPrompt(config, 'es');
        for (const locale of ['fr', 'it'] as const) {
          const prompt = getLinkedInSystemPrompt(config, locale);
          expect(prompt).not.toBe(es);
          expect(extractHeadings(prompt).length, locale).toBe(extractHeadings(es).length);
          expect(countRules(prompt), locale).toBe(countRules(es));
        }
      });
    }

    it('never allows estimated metrics in any locale', () => {
      for (const locale of ['es', 'en', 'fr', 'it'] as const) {
        const prompt = getLinkedInSystemPrompt({ includeVisualAnalysis: false, screenshotOnly: false }, locale);
        expect(prompt).not.toMatch(/estimad|estimated|estimé|stimat[ae] se/i);
        expect(prompt).toContain('~');
      }
    });

    it('does not weigh the photo or banner when no image was sent', () => {
      const textOnly = getLinkedInSystemPrompt({ includeVisualAnalysis: false, screenshotOnly: false }, 'en');
      expect(textOnly).not.toContain('photo + banner): 25%');
      expect(textOnly).toContain('## NO IMAGE');
      const withImage = getLinkedInSystemPrompt({ includeVisualAnalysis: true, screenshotOnly: false }, 'en');
      expect(withImage).toContain('photo + banner): 25%');
      expect(withImage).not.toContain('## NO IMAGE');
    });

    // One English instruction set plus `LINKEDIN_LOCALE` for es, en and it; fr keeps its
    // own prompt, pinned in prompt-legacy-pins.test.ts (ADR 0017).
    it('gives every locale the same instructions once its locale data is masked', () => {
      for (const config of [
        ...configs,
        { includeVisualAnalysis: false, screenshotOnly: false, hasTextVisualSignals: true },
      ]) {
        const masked = (locale: Locale) =>
          maskValues(getLinkedInSystemPrompt(config, locale), Object.entries(LINKEDIN_LOCALE[locale]));
        for (const locale of ['es', 'en', 'it'] as const) {
          expect(getLinkedInSystemPrompt(config, locale).startsWith(LINKEDIN_LOCALE[locale].outputLanguage)).toBe(true);
          expect(masked(locale), `${locale} ${JSON.stringify(config)}`).toBe(masked('en'));
        }
      }
    });
  });

  // ─── Job Fit / Onboarding: canonical prompt, French kept ───────────
  // es, en and it share one English instruction set; French keeps its own prompt
  // because the canonical one lost the blind A/B in French (ADR 0017).
  describe('Job Fit and onboarding canonical prompts', () => {
    const canonical = ['es', 'en', 'it'] as const;

    it('job fit differs only in its response-language lines', () => {
      const masked = (locale: Locale) =>
        maskValues(getJobFitSystemPrompt(locale), [
          ['responseLanguage', JOB_FIT_RESPONSE_LANGUAGE[locale]],
          ['language', PROMPT_LANGUAGE_NAME[locale]],
        ]);
      for (const locale of canonical) {
        expect(getJobFitSystemPrompt(locale).startsWith(JOB_FIT_RESPONSE_LANGUAGE[locale]), locale).toBe(true);
        expect(masked(locale), locale).toBe(masked('en'));
      }
      expect(getJobFitSystemPrompt('fr')).toContain('Réponds TOUJOURS en français');
    });

    it('onboarding differs only in its locale data', () => {
      const masked = (prompt: string, locale: Locale) =>
        maskValues(prompt, [...Object.entries(ONBOARDING_LOCALE[locale]), ['language', PROMPT_LANGUAGE_NAME[locale]]]);
      for (const locale of canonical) {
        expect(masked(getOnboardingFollowUpSystemPrompt(locale), locale), locale).toBe(
          masked(getOnboardingFollowUpSystemPrompt('en'), 'en'),
        );
        for (const mode of ['quick', 'interview'] as const) {
          expect(masked(getOnboardingProfileSystemPrompt(mode, locale), locale), `${locale} ${mode}`).toBe(
            masked(getOnboardingProfileSystemPrompt(mode, 'en'), 'en'),
          );
        }
      }
      expect(getOnboardingFollowUpSystemPrompt('fr')).toContain('Les questions sont en français');
      expect(getOnboardingProfileSystemPrompt('quick', 'fr')).toContain('UNIQUEMENT les compétences');
    });
  });

  // ─── Cover Letter / Job Fit ────────────────────────────────────────
  // Non-ES locales used to fall through to the Spanish prompt, so an Italian
  // user got a Spanish letter. Every app locale needs its own prompt.
  describe('Cover letter and job fit prompts', () => {
    const nonSpanish = routing.locales.filter((locale) => locale !== 'es');

    it.each(nonSpanish)('%s has its own cover letter system and user prompt', (locale) => {
      expect(getCoverLetterSystemPrompt(locale)).not.toBe(getCoverLetterSystemPrompt('es'));
      const user = (l: typeof locale | 'es') => getCoverLetterUserPrompt('Acme', 'PM', '', '', 'concise', l);
      expect(user(locale)).not.toBe(user('es'));
    });

    it.each(nonSpanish)('%s has its own job fit system prompt', (locale) => {
      expect(getJobFitSystemPrompt(locale)).not.toBe(getJobFitSystemPrompt('es'));
      expect(extractHeadings(getJobFitSystemPrompt(locale))).toHaveLength(
        extractHeadings(getJobFitSystemPrompt('es')).length,
      );
    });
  });

  // ─── Mock Interview ────────────────────────────────────────────────
  // The voice interviewer draws on the per-locale question banks for the
  // company style; every locale needs its own bank with the EN ids.
  describe('Mock Interview question banks', () => {
    const companies = COMPANY_TYPES;

    it.each(companies)('%s question bank keeps the EN ids and timings in every locale', (company) => {
      const shape = (locale: (typeof routing.locales)[number]) =>
        getQuestionsByCompany(company, locale).map(({ id, suggestedTime }) => ({ id, suggestedTime }));
      for (const locale of routing.locales) {
        expect(shape(locale), locale).toEqual(shape('en'));
      }
    });

    it.each(companies)('%s question bank is written separately for every locale', (company) => {
      const banks = routing.locales.map((locale) => ({
        locale,
        questions: new Set(getQuestionsByCompany(company, locale).map((q) => q.question)),
      }));
      for (const a of banks) {
        for (const b of banks) {
          if (a.locale === b.locale) continue;
          const shared = [...a.questions].filter((question) => b.questions.has(question));
          expect(shared, `${a.locale} questions also in ${b.locale}`).toEqual([]);
        }
      }
    });
  });
});

describe('CV Roast analysis language', () => {
  it.each(['es', 'en', 'fr', 'it'] as const)(
    'keeps CV quotes and ATS keywords in the CV language, first and last (%s)',
    (locale) => {
      const system = getRoastSystemPrompt({ locale: locale, level: 'honest', currentDate: 'today' });
      const user = getRoastUserPrompt({
        cvContent: 'CV',
        level: 'honest',
        targetRole: 'Data Analyst',
        totalPages: 1,
        locale: locale,
      });
      const firstLine = system.split('\n')[0];
      const lastLine = user.trim().split('\n').pop() ?? '';
      for (const line of [firstLine, lastLine]) {
        expect(line).toMatch(/ATS/);
        expect(line).toContain('"current"');
        expect(line).toContain('"before"');
      }
    },
  );
});

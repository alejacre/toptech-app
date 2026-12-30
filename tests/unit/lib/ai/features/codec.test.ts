// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { LOCALES } from '@/i18n/locales';
import { buildCVRoastJobParams } from '@/lib/ai/features/cv-roast/params';
import { cvRoastEvidence, decodeCvRoastPrompt } from '@/lib/ai/features/cv-roast/codec';
import { buildResumeJobParams } from '@/lib/ai/features/resume-builder/params';
import { decodeResumeBuilderPrompt } from '@/lib/ai/features/resume-builder/codec';
import { RESUME_BUILDER_LOCALES } from '@/lib/ai/prompts/resume-builder-prompts';
import { buildConfirmedFactsBlock } from '@/lib/ai/utils/profile-context';

const REFERENCE_DATE = new Date('2026-08-24T12:00:00');
const CV = 'Analista de datos en Empresa S.L. desde 2021. Automaticé el reporting con Python.';

describe('CV Roast codec: what the builder writes, the gate reads back', () => {
  it.each(LOCALES)('round-trips the CV, posting, facts, date and locale (%s)', (locale) => {
    const confirmedFacts = buildConfirmedFactsBlock({ structuredProfile: { keySkills: ['dbt'] }, locale });
    const source = decodeCvRoastPrompt(
      buildCVRoastJobParams({
        cvContent: CV,
        brutalityLevel: 'honest',
        locale,
        jobDescription: 'Buscamos analista con SQL.',
        confirmedFacts,
        referenceDate: REFERENCE_DATE,
        // The paid prompt has another voice line; the locale marker must survive it.
        modelTier: 'sonnet',
        profileContext: '\n\n<USER_PROFILE>\nperfil\n</USER_PROFILE>',
      }),
    );

    expect(source.cv).toBe(CV);
    expect(source.jobDescription).toBe('Buscamos analista con SQL.');
    expect(source.confirmedFacts).toContain('dbt');
    expect(source.referenceDate?.toISOString()).toBe(REFERENCE_DATE.toISOString());
    expect(source.locale).toBe(locale);
    expect(cvRoastEvidence(source)).toBe(`${CV}\n${source.confirmedFacts}`);
  });

  it('reads a scanned CV as having no text to grade against', () => {
    const source = decodeCvRoastPrompt(
      buildCVRoastJobParams({
        cvContent: '[SCANNED_PDF]',
        cvImage: { base64: 'AAAA', mediaType: 'image/jpeg', totalPages: 1 },
        brutalityLevel: 'brutal',
        locale: 'it',
        referenceDate: REFERENCE_DATE,
      }),
    );

    expect(source.cv).toBeNull();
    expect(cvRoastEvidence(source)).toBeNull();
    expect(source.jobDescription).toBe('');
    expect(source.locale).toBe('it');
  });

  it('refuses a stored message that is not content blocks instead of grading against nothing', () => {
    expect(() => decodeCvRoastPrompt({ systemPrompt: '', userMessage: 'plain text' })).toThrow();
  });
});

describe('Resume Builder codec', () => {
  it.each(RESUME_BUILDER_LOCALES)('round-trips every grounding block (%s)', (locale) => {
    const source = decodeResumeBuilderPrompt(
      buildResumeJobParams(
        {
          cvText: 'Lideré <3> equipos & proyectos.',
          roast: {
            sections: [],
            quickWins: [],
            hardTruths: [],
            atsScore: { score: 50, keywordsFound: [], keywordsMissing: [] },
            overallScore: 50,
          },
          jobContext: { company: 'Acme', role: 'COO', jobDescription: 'Contrato indefinido.' },
          userAnswers: [{ id: 'q1', question: '¿Alcance?', answer: 'Cuatro personas' }],
          unansweredPlaceholders: [{ question: '¿Contrato?', placeholder: '[tipo de contrato]' }],
        },
        locale,
        REFERENCE_DATE,
      ).userMessage,
    );

    expect(source).toEqual({
      originalCv: 'Lideré <3> equipos & proyectos.',
      confirmedFacts: '¿Alcance?: Cuatro personas',
      allowedPlaceholders: ['[tipo de contrato]'],
      jobDescription: 'Contrato indefinido.',
      referenceDate: REFERENCE_DATE,
      locale,
    });
  });
});

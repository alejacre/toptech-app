// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { CvRoastSource } from '@/lib/ai/features/cv-roast/codec';
import { checkResumeOutputInvariants } from '@/lib/ai/utils/resume-output-invariants';
import {
  INTERNAL_PROCESS_TIP_PATTERN,
  PEOPLE_MANAGEMENT_NEGATIVE_PATTERN,
  PEOPLE_MANAGEMENT_POSITIVE_PATTERN,
} from '@/lib/ai/utils/rule-lexicon';
import { validateCvRoastOutput } from '@/lib/ai/utils/validate-cv-roast-output';

/**
 * The sanitizers repair with the same lexicon the gate rejects on: text a
 * sanitizer leaves clean must never fail the gate. These cases used to differ
 * between the copies (the builder-only control phrases, French management
 * verbs, Italian clarification requests).
 */
const source = (cv: string): CvRoastSource => ({
  cv,
  confirmedFacts: null,
  jobDescription: '',
  referenceDate: new Date('2026-08-24T12:00:00'),
  locale: 'es',
});

const ROAST = {
  atsScore: { score: 62, keywordsFound: ['python'], keywordsMissing: [], formatIssues: [] },
  overallScore: 55,
  percentile: 'needs_improvement',
  sixSecondVerdict: 'Un CV con potencial que necesita logros medibles.',
  sections: [{ name: 'Resumen', score: 55, verdict: 'Describe funciones en lugar de logros.' }],
  hardTruths: [] as string[],
  quickWins: [],
  recruiterPerspective: 'El recruiter necesita ver impacto cuantificado antes de avanzar.',
};

describe('one rule lexicon for the sanitizers and the gate', () => {
  it.each([
    'Reescribe esta sección usando únicamente hechos confirmados.',
    'Confirma este dato antes de publicar la candidatura.',
    'Ho bisogno che tu chiarisca il ruolo nel team.',
  ])('the CV Roast sanitizer repairs what the gate would reject: %s', (hardTruth) => {
    const result = validateCvRoastOutput({ ...ROAST, hardTruths: [hardTruth] }, source('Analista de datos.'));
    expect(result.hardTruths).not.toContain(hardTruth);
    expect(checkResumeOutputInvariants('cvRoast', result)).toEqual([]);
  });

  it('audits a French people-management contradiction in the CV', () => {
    const result = validateCvRoastOutput(
      ROAST,
      source("J'ai encadré 8 managers. Contributeur individuel, sans management d'équipe."),
    );
    expect(JSON.stringify(result.hardTruths)).toContain('people management');
  });

  it('audits an Italian working-arrangement conflict between the CV and the posting', () => {
    const result = validateCvRoastOutput(ROAST, {
      ...source('Sviluppatrice a tempo parziale, 20 ore per settimana.'),
      jobDescription: 'Contratto a tempo pieno.',
    });
    expect(JSON.stringify(result.hardTruths)).toContain('disponibilidad real');
  });

  it.each([
    'Lideré un equipo de 6 personas.',
    'Managed a team of 4 direct reports.',
    "J'ai encadré une équipe de 5 personnes.",
  ])('reads a people-management claim: %s', (text) => {
    expect(PEOPLE_MANAGEMENT_POSITIVE_PATTERN.test(text)).toBe(true);
  });

  it.each(['Ledger reconciliation for 3 teams.', 'Mi empleador redujo equipos en 2024.', 'Led-acid battery reports.'])(
    'does not read a claim into a longer word: %s',
    (text) => {
      expect(PEOPLE_MANAGEMENT_POSITIVE_PATTERN.test(text)).toBe(false);
    },
  );

  it.each([
    'No he gestionado personas.',
    'Never had direct reports.',
    'Non ho mai avuto reports.',
    "Jamais de management d'équipe.",
    'Individual contributor.',
  ])('reads a denial of people management: %s', (text) => {
    expect(PEOPLE_MANAGEMENT_NEGATIVE_PATTERN.test(text)).toBe(true);
  });

  it.each([
    'Presented quarterly results to non-technical managers.',
    'Volunteer at a non-profit, reporting to two managers.',
  ])('does not read a hyphenated prefix as a denial: %s', (text) => {
    expect(PEOPLE_MANAGEMENT_NEGATIVE_PATTERN.test(text)).toBe(false);
  });

  it('matches a French shorthand that ends in an accented letter', () => {
    expect(INTERNAL_PROCESS_TIP_PATTERN.test('Utilise la réponse confirmée.')).toBe(true);
  });
});

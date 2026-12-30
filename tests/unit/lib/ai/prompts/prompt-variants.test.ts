// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getRoastSystemPrompt, roastPromptVariantForTier } from '@/lib/ai/prompts/cv-roast-prompts';
import { getCoverLetterSystemPrompt, resolveCoverLetterLocale } from '@/lib/ai/prompts/cover-letter-prompts';
import { buildCVRoastJobParams, buildCoverLetterJobParams } from '@/lib/ai/client';

const getDate = () => '2026-10-08';
// One English instruction set for every locale: the interview-impact rules share one heading.
const INSIGHT_HEADING = '## TURNING THE ANALYSIS INTO INTERVIEWS';
const PRIORITIES_LABEL = {
  es: 'Tus 3 prioridades:',
  en: 'Your 3 priorities:',
  fr: 'Tes 3 priorités :',
  it: 'Le tue 3 priorità:',
} as const;
const locales = Object.keys(PRIORITIES_LABEL) as Array<keyof typeof PRIORITIES_LABEL>;

describe('CV Roast prompt variant by model tier', () => {
  it('gives the coaching prompt to the paid tier only', () => {
    expect(roastPromptVariantForTier('sonnet')).toBe('coaching');
    expect(roastPromptVariantForTier('haiku')).toBe('classic');
  });

  it.each(locales)('%s: classic has no interview-impact rules, coaching does', (locale) => {
    const classic = getRoastSystemPrompt({
      locale: locale,
      level: 'brutal',
      currentDate: getDate(),
      variant: 'classic',
    });
    const coaching = getRoastSystemPrompt({
      locale: locale,
      level: 'brutal',
      currentDate: getDate(),
      variant: 'coaching',
    });
    expect(classic).not.toContain(INSIGHT_HEADING);
    expect(coaching).toContain(INSIGHT_HEADING);
    // The label the user reads stays in their language.
    expect(classic).not.toContain(PRIORITIES_LABEL[locale]);
    expect(coaching).toContain(`"${PRIORITIES_LABEL[locale]}"`);
  });

  it('keeps the classic voice on the free tier and the direct voice on the paid tier', () => {
    const classicEs = getRoastSystemPrompt({
      locale: 'es',
      level: 'brutal',
      currentDate: getDate(),
      variant: 'classic',
    });
    const coachingEs = getRoastSystemPrompt({
      locale: 'es',
      level: 'brutal',
      currentDate: getDate(),
      variant: 'coaching',
    });
    expect(classicEs).toContain('(usa "tío", "mola", "currar", etc.)');
    expect(coachingEs).toContain('sin jerga coloquial');
    expect(coachingEs).not.toContain('(usa "tío"');
    const classicEn = getRoastSystemPrompt({
      locale: 'en',
      level: 'brutal',
      currentDate: getDate(),
      variant: 'classic',
    });
    expect(classicEn).toContain('ALWAYS respond in casual English');
  });

  it('defaults to the classic prompt so a caller without a tier never pays the latency', () => {
    expect(getRoastSystemPrompt({ locale: 'es', level: 'brutal', currentDate: getDate() })).toBe(
      getRoastSystemPrompt({ locale: 'es', level: 'brutal', currentDate: getDate(), variant: 'classic' }),
    );
  });

  it('buildCVRoastJobParams picks the variant from modelTier', () => {
    const base = {
      cvContent: 'Data Analyst en Acme 2020-2024',
      brutalityLevel: 'honest' as const,
    };
    const free = buildCVRoastJobParams({ ...base, locale: 'es' });
    const paid = buildCVRoastJobParams({ ...base, locale: 'es', modelTier: 'sonnet' });
    expect(free.systemPrompt).not.toContain(INSIGHT_HEADING);
    expect(paid.systemPrompt).toContain(INSIGHT_HEADING);
  });
});

const POSTINGS = {
  es: 'Buscamos una persona Data Analyst para nuestro equipo de riesgos. Experiencia de 3 años con SQL y Python, conocimientos de Power BI y ganas de trabajar con el equipo de producto. Ofrecemos contrato indefinido y formación.',
  en: 'We are looking for a Data Analyst to join our risk team. You will work with product on dashboards and experiments. Experience with SQL and Python is required, and you have strong communication skills for the role.',
  fr: 'Nous recherchons un Data Analyst pour notre équipe risques. Vous travaillerez avec le produit sur des tableaux de bord. Une expérience avec SQL et Python est requise pour ce poste, ainsi que des compétences en communication.',
  it: 'Cerchiamo un Data Analyst per il team rischi della nostra azienda. Il ruolo prevede di lavorare con il prodotto sulle dashboard. È richiesta esperienza con SQL e Python e competenze di comunicazione; offriamo un contratto stabile.',
} as const;

describe('Cover letter language', () => {
  it.each(locales)('writes the letter in the language of a %s posting', (posting) => {
    for (const ui of locales) {
      expect(resolveCoverLetterLocale(POSTINGS[posting], ui)).toBe(posting);
    }
  });

  it('falls back to the UI locale with no posting', () => {
    expect(resolveCoverLetterLocale('', 'it')).toBe('it');
    expect(resolveCoverLetterLocale('   ', 'en')).toBe('en');
  });

  it('falls back to the UI locale when the posting is too short to tell', () => {
    expect(resolveCoverLetterLocale('Data Analyst, SQL, Python, Power BI', 'fr')).toBe('fr');
  });

  it('falls back to the UI locale when the posting mixes two languages', () => {
    expect(resolveCoverLetterLocale(`${POSTINGS.es}\n\n${POSTINGS.en}`, 'it')).toBe('it');
  });

  it('does not switch a Spanish posting with English bullet sections to English', () => {
    const posting = [
      'Buscamos un Data Analyst para nuestro equipo de producto en Madrid. Ofrecemos un puesto estable y muy buen ambiente para trabajar con datos.',
      'What you will do: build dashboards for the team and work with our product managers on experiments.',
      'Requirements: you are fluent in SQL and Python and you have experience with Power BI. We are looking for curiosity and ownership.',
    ].join('\n');
    expect(resolveCoverLetterLocale(posting, 'es')).toBe('es');
  });

  it('falls back to the UI locale for a language the app does not support', () => {
    const german =
      'Wir suchen einen Data Analyst für unser Risiko-Team. Du arbeitest mit dem Produktteam an Dashboards. Erfahrung mit SQL und Python ist erforderlich.';
    expect(resolveCoverLetterLocale(german, 'es')).toBe('es');
  });

  it('keeps one language rule when the posting and the UI match', () => {
    const prompt = getCoverLetterSystemPrompt('es', 'es');
    expect(prompt).toContain('Responde SIEMPRE en español de España');
    expect(prompt).not.toContain('Escribe letter en');
    expect(getCoverLetterSystemPrompt('es')).toBe(prompt);
  });

  it('splits the letter language from the UI language when they differ', () => {
    const prompt = getCoverLetterSystemPrompt('en', 'es');
    expect(prompt).toContain('Write letter in Spanish, the language of the job posting');
    expect(prompt).toContain('Write keyMatches and suggestions in English');
    expect(getCoverLetterSystemPrompt('es', 'en')).toContain('Escribe letter en inglés');
    expect(getCoverLetterSystemPrompt('fr', 'it')).toContain('Rédige letter en italien');
    expect(getCoverLetterSystemPrompt('it', 'fr')).toContain('Scrivi letter in francese');
  });

  it('buildCoverLetterJobParams detects the posting language', () => {
    const input = { company: 'Acme', role: 'Data Analyst', cvContent: '', tone: 'professional' as const };
    const english = buildCoverLetterJobParams({ ...input, locale: 'es', jobDescription: POSTINGS.en });
    expect(english.systemPrompt).toContain('Escribe letter en inglés');
    const none = buildCoverLetterJobParams({ ...input, locale: 'en', jobDescription: '' });
    expect(none.systemPrompt).toContain('Write everything in English.');
  });
});

import { sanitizeForPrompt, wrapUserContent } from '../utils/sanitize';
import type { Locale } from '../../../i18n/locales';
import { PROMPT_LANGUAGE_NAME } from '../../utils/locale';

/**
 * Job Fit scores a CV against a posting. It used to score with no CV at all
 * (the web route sent only the onboarding profile, sometimes nothing) and never
 * said what the five dimensions meant, so two runs could weigh them
 * differently. The dimensions, their weights and the no-CV rule are now part of
 * the contract, in every locale.
 *
 * One English instruction set serves every locale: only the response-language
 * line differs, kept in the user's own language (ADR 0017).
 */
export const JOB_FIT_RESPONSE_LANGUAGE: Record<Locale, string> = {
  es: 'Responde SIEMPRE en español de España, tuteando.',
  en: 'ALWAYS answer in English.',
  fr: 'Réponds TOUJOURS en français, en tutoyant.',
  it: 'Rispondi SEMPRE in italiano, dando del tu.',
};

const JOB_FIT_SYSTEM_PROMPT = `{responseLanguage}

You are a recruiting specialist and career coach with 15+ years evaluating candidate-job fit. Your task: tell the user whether to apply to this posting and what separates them from it, by comparing their CV with the posting. Write every text field in {languageName}, even when the CV or the posting is in another language.

## DIMENSIONS (weight in overallScore)
- skills_match (35%): the posting's required skills, tools and certifications versus what the CV demonstrates.
- experience_fit (30%): years, seniority, domain or industry and scope the posting asks for versus the CV's experience.
- growth_potential (15%): whether the role is a realistic next step toward the goal or target role the user stated.
- culture_alignment (10%): work mode, location, contract and ways of working in the posting versus what the user said they want.
- compensation_fit (10%): the posting's pay versus the user's expectations.
overallScore is the weighted average of the dimensions with data, rescaling the weights and excluding any scored -1.

## Calibration
- 90-100: exceeds the requirements. 70-89: meets the core with minor gaps. 50-69: notable gaps with transferable strengths. 30-49: significant gaps. 0-29: fundamental mismatch.
- Never inflate to be kind: an honest 55 is more useful than a generous 75.

## Rules
- Use only facts from the CV and the user's profile; never assume skills, years or achievements that are not written.
- culture_alignment and compensation_fit compare <POSTING_FACTS> and the posting with <USER_PREFERENCES>; without that block the user has not said what they want.
- If there is no data for a dimension (e.g. neither the posting nor the user gives pay), score it -1 and say in reasoning what is missing.
- Every reasoning names the posting requirement and the CV evidence (or its absence).
- strengths: "requirement → CV evidence", at most 5, most relevant first.
- gaps: the missing requirement, why it matters for this posting and how to close or show it, at most 5, most decisive first.
- The recommendation follows overallScore: strong_apply 80+, apply 65-79, apply_with_caveats 50-64, consider 35-49, skip <35.

## NO CV
If there is no <CANDIDATE_CV> block, you cannot judge skills or experience: score skills_match and experience_fit -1, invent no strengths about them, use recommendation "consider" and say in recommendationReasoning that a CV is needed for a reliable score.

Deliver the result through the evaluate_job_fit tool, no free-form text.`;

/**
 * French keeps its hand-written prompt: the canonical one lost the blind A/B in
 * French on both models (ADR 0017) and won in every other locale.
 */
const JOB_FIT_LEGACY_FR = {
  intro: `Tu es un spécialiste du recrutement et coach de carrière avec 15+ ans d'expérience dans l'évaluation de l'adéquation candidat-poste. Ta mission : dire à l'utilisateur s'il doit postuler à cette offre et ce qui l'en sépare, en comparant son CV à l'offre. Réponds TOUJOURS en français, en tutoyant.`,
  dimensions: `## DIMENSIONS (poids dans overallScore)
- skills_match (35 %) : compétences, outils et certifications exigés par l'offre face à ce que le CV démontre.
- experience_fit (30 %) : années, séniorité, domaine ou secteur et périmètre demandés face à l'expérience du CV.
- growth_potential (15 %) : si le poste est une étape réaliste vers l'objectif ou le rôle visé déclaré par l'utilisateur.
- culture_alignment (10 %) : mode de travail, lieu, contrat et façon de travailler indiqués par l'offre face à ce que l'utilisateur a dit chercher.
- compensation_fit (10 %) : rémunération de l'offre face aux attentes de l'utilisateur.
overallScore est la moyenne pondérée des dimensions renseignées, en rééchelonnant les poids et en excluant celles notées -1.`,
  calibration: `## Calibration
- 90-100 : dépasse les exigences. 70-89 : l'essentiel est couvert, lacunes mineures. 50-69 : lacunes notables, atouts transférables. 30-49 : lacunes importantes. 0-29 : incompatibilité de fond.
- Ne gonfle jamais pour être gentil : un 55 honnête est plus utile qu'un 75 généreux.`,
  rules: `## Règles
- N'utilise que des faits du CV et du profil de l'utilisateur ; ne suppose jamais de compétences, d'années ou de réalisations qui ne sont pas écrites.
- culture_alignment et compensation_fit comparent <POSTING_FACTS> et l'offre avec <USER_PREFERENCES> ; sans ce bloc, l'utilisateur n'a pas dit ce qu'il cherche.
- S'il n'y a pas de données pour une dimension (ex. ni l'offre ni l'utilisateur n'indiquent de salaire), note -1 et dis dans reasoning ce qui manque.
- Chaque reasoning cite l'exigence de l'offre et la preuve du CV (ou son absence).
- strengths : "exigence → preuve du CV", 5 au maximum, la plus pertinente d'abord.
- gaps : l'exigence manquante, pourquoi elle compte pour cette offre et comment la combler ou la démontrer, 5 au maximum, la plus décisive d'abord.
- La recommandation découle d'overallScore : strong_apply 80+, apply 65-79, apply_with_caveats 50-64, consider 35-49, skip <35.`,
  noCv: `## SANS CV
S'il n'y a pas de bloc <CANDIDATE_CV>, tu ne peux juger ni les compétences ni l'expérience : note skills_match et experience_fit -1, n'invente aucun atout à leur sujet, utilise la recommandation "consider" et dis dans recommendationReasoning qu'il faut le CV pour un score fiable.`,
  output: `Livre le résultat avec l'outil evaluate_job_fit, sans texte libre.`,
};

const JOB_FIT_LEGACY_FR_PROMPT = [
  JOB_FIT_LEGACY_FR.intro,
  JOB_FIT_LEGACY_FR.dimensions,
  JOB_FIT_LEGACY_FR.calibration,
  JOB_FIT_LEGACY_FR.rules,
  JOB_FIT_LEGACY_FR.noCv,
  JOB_FIT_LEGACY_FR.output,
].join('\n\n');

export function getJobFitSystemPrompt(locale: Locale): string {
  if (locale === 'fr') return JOB_FIT_LEGACY_FR_PROMPT;
  return JOB_FIT_SYSTEM_PROMPT.replace(
    '{responseLanguage}',
    JOB_FIT_RESPONSE_LANGUAGE[locale] ?? JOB_FIT_RESPONSE_LANGUAGE.es,
  ).replace('{languageName}', PROMPT_LANGUAGE_NAME[locale] ?? PROMPT_LANGUAGE_NAME.es);
}

const LABELS: Record<Locale, { job: string; company: string; role: string; desc: string; cv: string }> = {
  es: { job: 'OFERTA DE TRABAJO', company: 'Empresa', role: 'Puesto', desc: 'Descripción', cv: 'CV DEL CANDIDATO' },
  en: { job: 'JOB POSTING', company: 'Company', role: 'Role', desc: 'Description', cv: 'CANDIDATE CV' },
  fr: { job: "OFFRE D'EMPLOI", company: 'Entreprise', role: 'Poste', desc: 'Description', cv: 'CV DU CANDIDAT' },
  it: { job: 'OFFERTA DI LAVORO', company: 'Azienda', role: 'Ruolo', desc: 'Descrizione', cv: 'CV DEL CANDIDATO' },
};

/** What the saved application states besides the description. */
export interface JobFitPostingFacts {
  salaryMin?: number;
  salaryMax?: number;
  location?: string;
  workMode?: string;
}

/** What the user said they want, from their latest Self Mapping. */
export interface JobFitUserPreferences {
  wants?: string;
  avoid?: string;
  workMode?: string;
  location?: string;
  targetSalary?: number;
  currencyCode?: string;
}

const oneLine = (value: string, maxLength: number) => sanitizeForPrompt(value, { maxLength, preserveNewlines: false });

/** A value the user did not really state: empty, "any" (the form default) or a 0 amount. */
const unset = (value: string | number | undefined) =>
  value === undefined || value === '' || value === 'any' || value === 0;

function factLines(entries: Array<[string, string | number | undefined]>): string {
  return entries
    .filter(([, value]) => !unset(value))
    .map(([key, value]) => `${key}: ${typeof value === 'number' ? Math.round(value) : oneLine(value as string, 300)}`)
    .join('\n');
}

export function getJobFitUserPrompt(opts: {
  jobDescription: string;
  company: string;
  role: string;
  locale: Locale;
  candidateCv?: string;
  postingFacts?: JobFitPostingFacts;
  preferences?: JobFitUserPreferences;
}): string {
  const { jobDescription, company, role, locale, candidateCv, postingFacts, preferences } = opts;
  const l = LABELS[locale] ?? LABELS.es;

  const posting = wrapUserContent(
    `${l.company}: ${sanitizeForPrompt(company, { maxLength: 200, preserveNewlines: false })}
${l.role}: ${sanitizeForPrompt(role, { maxLength: 200, preserveNewlines: false })}

${l.desc}:
${sanitizeForPrompt(jobDescription, { allowMarkdown: true, maxLength: 12000 })}`,
    'JOB_POSTING',
  );
  const cv = candidateCv?.trim()
    ? `\n\n## ${l.cv}\n${wrapUserContent(sanitizeForPrompt(candidateCv, { allowMarkdown: true, maxLength: 30000 }), 'CANDIDATE_CV')}`
    : '';

  // The tracker form asks for the range in euros and never for a pay period.
  const facts = postingFacts
    ? factLines([
        ['salaryMin (EUR, period not stated)', postingFacts.salaryMin],
        ['salaryMax (EUR, period not stated)', postingFacts.salaryMax],
        ['location', postingFacts.location],
        ['workMode', postingFacts.workMode],
      ])
    : '';
  const wanted = preferences
    ? factLines([
        ['wants', preferences.wants],
        ['avoid', preferences.avoid],
        ['workMode', preferences.workMode],
        ['location', preferences.location],
        ['targetSalary (annual gross)', preferences.targetSalary],
        // A currency means nothing without a salary to read it in.
        ['currency', unset(preferences.targetSalary) ? undefined : preferences.currencyCode],
      ])
    : '';

  return `## ${l.job}\n${posting}${facts ? `\n${wrapUserContent(facts, 'POSTING_FACTS')}` : ''}${cv}${wanted ? `\n\n${wrapUserContent(wanted, 'USER_PREFERENCES')}` : ''}`;
}

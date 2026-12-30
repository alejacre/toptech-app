import { sanitizeForPrompt, wrapUserContent } from './sanitize';
import { localized } from '../../utils/locale';
import { PROMPT_TAGS } from '../prompts/prompt-tags';
import type { Locale } from '../../../i18n/locales';

interface JobContextOptions {
  company?: string;
  jobRole?: string;
  jobDescription?: string;
  locale: Locale;
}

/**
 * Builds a standardized job context block for AI prompts
 * Returns empty string if no job context is provided
 */
export function buildJobContextBlock(options: JobContextOptions): string {
  const { company, jobRole, jobDescription, locale } = options;

  if (!company && !jobRole && !jobDescription) {
    return '';
  }

  const parts: string[] = [];

  parts.push(
    localized(locale, {
      en: '## JOB CONTEXT',
      fr: '## CONTEXTE DU POSTE',
      es: '## CONTEXTO DEL PUESTO',
      it: '## CONTESTO DEL RUOLO',
    }),
  );

  if (company) {
    const sanitizedCompany = sanitizeForPrompt(company, { maxLength: 200 });
    const label = localized(locale, { en: 'Company', fr: 'Entreprise', es: 'Empresa', it: 'Azienda' });
    parts.push(`${label}: ${sanitizedCompany}`);
  }

  if (jobRole) {
    const sanitizedRole = sanitizeForPrompt(jobRole, { maxLength: 200 });
    const label = localized(locale, { en: 'Role', fr: 'Rôle', es: 'Rol', it: 'Ruolo' });
    parts.push(`${label}: ${sanitizedRole}`);
  }

  if (jobDescription) {
    const sanitizedJD = sanitizeForPrompt(jobDescription, { maxLength: 5000 });
    const wrappedJD = wrapUserContent(sanitizedJD, PROMPT_TAGS.jobDescription);
    parts.push(wrappedJD);

    parts.push(
      localized(locale, {
        en: 'Evaluate against these specific requirements.',
        fr: 'Évalue par rapport à ces exigences spécifiques.',
        es: 'Evalúa contra estos requisitos específicos.',
        it: 'Valuta rispetto a questi requisiti specifici.',
      }),
    );
  }

  return '\n\n' + parts.join('\n');
}

/**
 * Builds job context for salary analysis (slightly different format)
 */
export function buildSalaryJobContext(jobDescription: string | undefined, locale: Locale): string {
  if (!jobDescription) {
    return '';
  }

  const sanitizedJD = sanitizeForPrompt(jobDescription, { maxLength: 5000 });
  const wrappedJD = wrapUserContent(sanitizedJD, PROMPT_TAGS.jobDescription);

  if (locale === 'en') {
    return `\n\n## Job description\n${wrappedJD}\nUse this description to calibrate the salary range more precisely.`;
  }

  if (locale === 'fr') {
    return `\n\n## Description du poste\n${wrappedJD}\nUtilise cette description pour calibrer la fourchette salariale plus précisément.`;
  }

  if (locale === 'it') {
    return `\n\n## Descrizione del ruolo\n${wrappedJD}\nUsa questa descrizione per calibrare la fascia salariale con più precisione.`;
  }

  return `\n\n## Descripción del puesto\n${wrappedJD}\nUsa esta descripción para calibrar el rango salarial con más precisión.`;
}

import { resolveLocale, type Locale } from '@/i18n/locales';

/**
 * Section headings and the "present" marker of an exported Mi CV document, in
 * the document's own language. Shared by the ATS PDF and the DOCX export so both
 * files read identically to a parser and to a recruiter.
 */
export interface ResumeDocumentCopy {
  summary: string;
  experience: string;
  education: string;
  skills: string;
  languages: string;
  certifications: string;
  present: string;
}

export const RESUME_DOCUMENT_COPY: Record<Locale, ResumeDocumentCopy> = {
  es: {
    summary: 'Resumen profesional',
    experience: 'Experiencia',
    education: 'Formación',
    skills: 'Aptitudes',
    languages: 'Idiomas',
    certifications: 'Certificaciones',
    present: 'Actualidad',
  },
  en: {
    summary: 'Professional summary',
    experience: 'Experience',
    education: 'Education',
    skills: 'Skills',
    languages: 'Languages',
    certifications: 'Certifications',
    present: 'Present',
  },
  fr: {
    summary: 'Résumé professionnel',
    experience: 'Expérience',
    education: 'Formation',
    skills: 'Compétences',
    languages: 'Langues',
    certifications: 'Certifications',
    present: "Aujourd'hui",
  },
  it: {
    summary: 'Profilo professionale',
    experience: 'Esperienza',
    education: 'Formazione',
    skills: 'Competenze',
    languages: 'Lingue',
    certifications: 'Certificazioni',
    present: 'Attuale',
  },
};

export function resumeDocumentCopy(locale: string | undefined): ResumeDocumentCopy {
  return RESUME_DOCUMENT_COPY[resolveLocale(locale)];
}

/** `2021 – 2023`, `2021 – Actualidad`, or `2023` alone; empty when no date. */
export function resumeDateRange(start: string | undefined, end: string | undefined, present: string): string {
  if (!start && !end) return '';
  return `${start ?? ''}${start && (end || present) ? ' – ' : ''}${end || (start ? present : '')}`;
}

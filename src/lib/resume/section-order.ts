import type { ResumeCareerLevel, ResumeDocumentContent } from '../../../convex/lib/resumeDocumentValidators';

export type ResumeBodySection = Exclude<keyof ResumeDocumentContent, 'header'>;

const DEFAULT_ORDER: readonly ResumeBodySection[] = [
  'summary',
  'experiences',
  'education',
  'skills',
  'languages',
  'certifications',
  'customSections',
];

/** Someone starting out sells their education and projects before a short work history. */
const STUDENT_ORDER: readonly ResumeBodySection[] = [
  'summary',
  'education',
  'customSections',
  'experiences',
  'skills',
  'languages',
  'certifications',
];

/**
 * Order of the CV body for a career stage. One function so the editor preview,
 * the PDF and the DOCX always show the sections in the same order.
 */
export function resumeSectionOrder(level: ResumeCareerLevel | undefined): readonly ResumeBodySection[] {
  return level === 'student' ? STUDENT_ORDER : DEFAULT_ORDER;
}

import type { ResumeDocumentContent } from '../../../convex/lib/resumeDocumentValidators';

/** A document body with nothing in it yet: every list present and empty, no header fields. */
export const EMPTY_RESUME_CONTENT: ResumeDocumentContent = {
  header: {},
  summary: '',
  experiences: [],
  education: [],
  skills: [],
  languages: [],
  certifications: [],
  customSections: [],
};

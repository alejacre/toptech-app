/**
 * The fences the CV Roast and Resume Builder prompts put the person's material
 * in. The prompt builders write them, the feature codecs read them back for the
 * output gates, and the gates reject any output that leaks one of the names.
 */
export const PROMPT_TAGS = {
  cvContent: 'CV_CONTENT',
  confirmedFacts: 'USER_CONFIRMED_FACTS',
  jobDescription: 'JOB_DESCRIPTION',
  originalCv: 'ORIGINAL_CV',
  targetJobContext: 'TARGET_JOB_CONTEXT',
  unansweredPlaceholders: 'UNANSWERED_PLACEHOLDERS',
  referenceDate: 'REFERENCE_DATE_ISO',
} as const;

import { v, type Infer } from 'convex/values';

/**
 * The structured body of a "Mi CV" document. Shared by the `resumeDocuments`
 * table, the public create/update mutations and the `resumeExtract` AI output
 * shape, so the same contract holds at every boundary.
 *
 * Every list is required (possibly empty) and every scalar in `header` is
 * optional: a CV without a phone number is still a complete document.
 */
export const resumeHeaderValidator = v.object({
  name: v.optional(v.string()),
  headline: v.optional(v.string()),
  email: v.optional(v.string()),
  phone: v.optional(v.string()),
  location: v.optional(v.string()),
  linkedin: v.optional(v.string()),
  website: v.optional(v.string()),
});

export const resumeExperienceValidator = v.object({
  company: v.string(),
  role: v.string(),
  location: v.optional(v.string()),
  startDate: v.optional(v.string()),
  endDate: v.optional(v.string()),
  bullets: v.array(v.string()),
});

export const resumeEducationValidator = v.object({
  school: v.string(),
  degree: v.string(),
  field: v.optional(v.string()),
  startDate: v.optional(v.string()),
  endDate: v.optional(v.string()),
});

export const resumeCustomSectionValidator = v.object({
  title: v.string(),
  items: v.array(v.string()),
});

export const resumeDocumentContentFields = {
  header: resumeHeaderValidator,
  summary: v.string(),
  experiences: v.array(resumeExperienceValidator),
  education: v.array(resumeEducationValidator),
  skills: v.array(v.string()),
  languages: v.array(v.string()),
  certifications: v.array(v.string()),
  customSections: v.array(resumeCustomSectionValidator),
};

export const resumeDocumentContentValidator = v.object(resumeDocumentContentFields);

export type ResumeDocumentContent = Infer<typeof resumeDocumentContentValidator>;
export type ResumeHeader = Infer<typeof resumeHeaderValidator>;
export type ResumeExperience = Infer<typeof resumeExperienceValidator>;
export type ResumeEducation = Infer<typeof resumeEducationValidator>;
export type ResumeCustomSection = Infer<typeof resumeCustomSectionValidator>;

/** The editable body of a stored document, without ids and bookkeeping. */
export function resumeDocumentContentOf(doc: ResumeDocumentContent): ResumeDocumentContent {
  return {
    header: doc.header,
    summary: doc.summary,
    experiences: doc.experiences,
    education: doc.education,
    skills: doc.skills,
    languages: doc.languages,
    certifications: doc.certifications,
    customSections: doc.customSections,
  };
}

/**
 * Where the person stands in their career. It orders the sections (students
 * lead with education and projects) and tunes the guided interview and the
 * review; it never reaches the exported file.
 */
export const RESUME_CAREER_LEVELS = ['student', 'experienced', 'switcher'] as const;
export const resumeCareerLevelValidator = v.union(
  v.literal('student'),
  v.literal('experienced'),
  v.literal('switcher'),
);
export type ResumeCareerLevel = Infer<typeof resumeCareerLevelValidator>;

/** Visual template of the exported CV. Both are single-column, real-text, ATS-readable. */
export const RESUME_TEMPLATES = ['classic', 'modern'] as const;
export const resumeTemplateValidator = v.union(v.literal('classic'), v.literal('modern'));
export type ResumeTemplate = Infer<typeof resumeTemplateValidator>;

/** Document settings outside the CV body; all optional so older documents stay valid. */
export const resumeDocumentSettingsFields = {
  targetRole: v.optional(v.string()),
  careerLevel: v.optional(resumeCareerLevelValidator),
  template: v.optional(resumeTemplateValidator),
};

/** What the AI did for one quota-bearing assist. */
export const resumeAssistKindValidator = v.union(
  v.literal('extract'),
  v.literal('improve'),
  v.literal('tailor'),
  v.literal('questions'),
);
export type ResumeAssistKind = Infer<typeof resumeAssistKindValidator>;

/**
 * Server-owned context stored on a resume AI job so `aiJobs.completeJob` can
 * record the assist (the quota unit) without trusting a later client call.
 */
export const resumeJobContextValidator = v.object({
  documentId: v.optional(v.id('resumeDocuments')),
  /** Path inside the document the assist targets ('document' for extraction). */
  target: v.string(),
  kind: resumeAssistKindValidator,
  /**
   * The rewrite that follows a questions job: that job already paid the assist,
   * so this one is not charged. Checked server-side (owned, completed, same
   * document and target, used once).
   */
  prepaidByJobId: v.optional(v.id('aiJobs')),
});
export type ResumeJobContext = Infer<typeof resumeJobContextValidator>;

/** Hard caps mirrored by the Zod schemas; a document past these is not a CV. */
export const RESUME_DOCUMENT_LIMITS = {
  title: 120,
  targetRole: 120,
  summary: 2000,
  headerField: 200,
  /** Free-text period such as "Marzo 2022" or "Actualidad". */
  date: 40,
  listItem: 400,
  bullet: 600,
  experiences: 30,
  bulletsPerExperience: 15,
  education: 15,
  skills: 60,
  languages: 15,
  certifications: 30,
  customSections: 8,
  customItems: 20,
} as const;

/**
 * "Mi material": documents the person keeps in their account (old CVs,
 * project write-ups, READMEs, notes) whose text the AI may draw facts from.
 * The text is extracted in the browser; only text is stored.
 */
export const resumeMaterialFormatValidator = v.union(
  v.literal('pdf'),
  v.literal('docx'),
  v.literal('md'),
  v.literal('txt'),
  v.literal('note'),
);
export type ResumeMaterialFormat = Infer<typeof resumeMaterialFormatValidator>;

export const RESUME_MATERIAL_LIMITS = {
  items: 12,
  title: 120,
  /** Per document: enough for a long CV or a detailed project write-up. */
  chars: 40_000,
  /** Across the account, so one person's material stays a bounded prompt input. */
  totalChars: 200_000,
  /** Material text sent with one assist, as the most relevant excerpts. */
  promptChars: 8_000,
} as const;

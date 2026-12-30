import { z } from 'zod';
import { RESUME_DOCUMENT_LIMITS as L } from '../../../convex/lib/resumeDocumentValidators';
import { LOCALES } from '@/i18n/locales';
import { assistTargetSchema } from '@/lib/resume/assist-target';
import { MAX_CV_IMAGE_BASE64_CHARS, MAX_CV_TEXT_CHARS } from '@/lib/resume/cv-text';
import { localeSchema } from './locale';

/** Kept for the user MCP tools, which read the same list. */
export const RESUME_DOCUMENT_LOCALES = LOCALES;

/**
 * Start a structured extraction from exactly one source: the caller's own roast
 * (text read server-side), the text of a PDF the browser just parsed, or, for a
 * scanned CV with no text layer, its first page rendered as an image. The web
 * CV Roast flow already sends browser-parsed text; the resulting document
 * belongs to the user and is theirs to edit, so the source carries no trust
 * boundary.
 */
export const resumeExtractSchema = z
  .object({
    locale: localeSchema.default('es'),
    roastId: z.string().min(1).max(64).optional(),
    cvText: z.string().min(1).max(MAX_CV_TEXT_CHARS).optional(),
    cvImage: z
      .object({
        base64: z.string().min(1).max(MAX_CV_IMAGE_BASE64_CHARS),
        mediaType: z.literal('image/jpeg'),
      })
      .optional(),
    title: z.string().max(L.title).optional(),
  })
  .refine((data) => [data.roastId, data.cvText, data.cvImage].filter(Boolean).length === 1, {
    message: 'Provide exactly one of roastId, cvText or cvImage',
    path: ['cvText'],
  });

/**
 * Ask for 1-3 rewrites of one field. The current text is read server-side from
 * the owned document at `target`; the client only names the field and may add a
 * steer (a roast quick win, the gaps a job-fit found).
 */
export const resumeAssistSchema = z
  .object({
    documentId: z.string().min(1).max(64),
    target: assistTargetSchema,
    kind: z.enum(['improve', 'tailor']).default('improve'),
    instruction: z.string().max(600).optional(),
    jobApplicationId: z.string().min(1).max(64).optional(),
    /** A pasted job posting to tailor towards when no tracked application carries it. */
    offerText: z.string().trim().min(1).max(8000).optional(),
    /** The person's answers to the questions job, which also paid for this rewrite. */
    answers: z
      .array(z.object({ question: z.string().trim().min(1).max(200), answer: z.string().trim().min(1).max(300) }))
      .max(3)
      .optional(),
    questionsJobId: z.string().min(1).max(64).optional(),
    locale: localeSchema.default('es'),
  })
  // Answers are evidence for the grounding gate, so they only come with the questions they answer.
  .refine((data) => !data.answers?.length || Boolean(data.questionsJobId), {
    message: 'answers need their questionsJobId',
    path: ['answers'],
  });

/** Ask up to three questions about one field before rewriting it (pays the assist). */
export const resumeQuestionsSchema = z.object({
  documentId: z.string().min(1).max(64),
  target: assistTargetSchema,
  locale: localeSchema.default('es'),
});

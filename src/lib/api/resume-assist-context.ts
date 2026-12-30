import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import type { ResumeAssistInput } from '@/lib/ai/prompts/resume-assist-prompts';
import type { ResumeQuestionsInput } from '@/lib/ai/prompts/resume-questions-prompts';
import { fetchJobContext, fetchMaterialExcerpts } from '@/lib/api/resume-builder-utils';
import type { ProfileSource } from '@/lib/api/profile-utils';
import { getTextAtPath } from '@/lib/resume/document-paths';
import { resumeDocumentContentOf } from '../../../convex/lib/resumeDocumentValidators';

/**
 * Inputs of the Mi CV "questions, then rewrite" flow, shared by the web routes
 * (`/api/resume/questions`, `/api/resume/assist`) and the user MCP tools, so
 * both send the model the same document, material excerpts and answers. Every
 * read runs as the caller and is owner-scoped: another user's document or
 * questions job reads as not found. Quota stays in `aiJobs.create`.
 */

/** The web routes' 400 copy for each failure (the app shows it as is). */
export const RESUME_CONTEXT_ERRORS = {
  document_not_found: 'Documento no encontrado',
  field_not_found: 'Campo no encontrado',
  questions_not_found: 'Preguntas no encontradas',
} as const;

type Failure = { ok: false; code: 'document_not_found' | 'field_not_found' | 'questions_not_found' };

export type ResumeQuestionsContext =
  { ok: true; documentId: Id<'resumeDocuments'>; input: ResumeQuestionsInput } | Failure;

export async function loadResumeQuestionsContext(
  source: ProfileSource,
  data: { documentId: string; target: string },
): Promise<ResumeQuestionsContext> {
  const documentId = data.documentId as Id<'resumeDocuments'>;
  const doc = await source.convex.query(api.resumeDocuments.getById, { id: documentId });
  if (!doc) return { ok: false, code: 'document_not_found' };
  const currentText = getTextAtPath(doc, data.target);
  if (currentText === null || !currentText.trim()) return { ok: false, code: 'field_not_found' };
  const material = await fetchMaterialExcerpts(source, doc, data.target, currentText);
  return {
    ok: true,
    documentId,
    input: {
      document: resumeDocumentContentOf(doc),
      target: data.target,
      currentText,
      material: material.length ? material : undefined,
    },
  };
}

export interface ResumeAssistRequest {
  documentId: string;
  target: string;
  kind: 'improve' | 'tailor';
  instruction?: string;
  jobApplicationId?: string;
  /** A pasted job posting to tailor towards when no tracked application carries it. */
  offerText?: string;
  answers?: Array<{ question: string; answer: string }>;
  questionsJobId?: string;
}

export type ResumeAssistContext =
  | {
      ok: true;
      documentId: Id<'resumeDocuments'>;
      input: ResumeAssistInput;
      /** The questions job that already paid for this rewrite; Convex verifies it once. */
      prepaidByJobId?: Id<'aiJobs'>;
    }
  | Failure;

export async function loadResumeAssistContext(
  source: ProfileSource,
  data: ResumeAssistRequest,
): Promise<ResumeAssistContext> {
  const documentId = data.documentId as Id<'resumeDocuments'>;
  const doc = await source.convex.query(api.resumeDocuments.getById, { id: documentId });
  if (!doc) return { ok: false, code: 'document_not_found' };

  const currentText = getTextAtPath(doc, data.target);
  if (currentText === null) return { ok: false, code: 'field_not_found' };

  // Keep only answers to questions that job really asked; anything else is not the person's evidence.
  const questionsJob = data.questionsJobId
    ? await source.convex.query(api.aiJobs.getStatus, { jobId: data.questionsJobId as Id<'aiJobs'> })
    : null;
  if (data.questionsJobId && (!questionsJob || questionsJob.type !== 'resumeQuestions')) {
    return { ok: false, code: 'questions_not_found' };
  }
  const asked = new Set(
    ((questionsJob?.result as { questions?: Array<{ question: string }> } | undefined)?.questions ?? []).map(
      (q) => q.question,
    ),
  );
  const answers = (data.answers ?? []).filter((a) => asked.has(a.question));

  const [jobContext, material] = await Promise.all([
    data.kind === 'tailor' ? fetchJobContext(source, data.jobApplicationId ?? doc.jobApplicationId) : undefined,
    fetchMaterialExcerpts(source, doc, data.target, currentText),
  ]);
  // A pasted posting is the freshest description of the job; the tracked
  // application still names the company and role when there is one.
  const tailorContext =
    data.kind === 'tailor' && data.offerText ? { ...jobContext, jobDescription: data.offerText } : jobContext;

  return {
    ok: true,
    documentId,
    prepaidByJobId: data.questionsJobId ? (data.questionsJobId as Id<'aiJobs'>) : undefined,
    input: {
      document: resumeDocumentContentOf(doc),
      target: data.target,
      currentText,
      kind: data.kind,
      instruction: data.instruction,
      jobContext: tailorContext ?? undefined,
      material: material.length ? material : undefined,
      answers: answers.length ? answers : undefined,
    },
  };
}

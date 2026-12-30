import type { ConvexHttpClient } from 'convex/browser';
import type { Infer } from 'convex/values';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import type { voiceCvSourceValidator } from '../../../convex/lib/voiceInterviewValidators';
import { resumeDocumentToText } from './document-text';

type QueryClient = Pick<ConvexHttpClient, 'query'>;

/** Which CV a tool reads: a Mi CV document, a CV Roast's source text, or none. */
export type CvSource = Infer<typeof voiceCvSourceValidator>;

/**
 * The text of one saved CV, read as the user (the queries return null for
 * someone else's row). Null when the source is `none`, missing or has no text,
 * e.g. a roast of a scanned PDF, which is saved without text.
 */
export async function loadCvText(client: QueryClient, source: CvSource): Promise<string | null> {
  if (source.kind === 'none') return null;
  if (source.kind === 'resume') {
    const doc = await client.query(api.resumeDocuments.getById, { id: source.id });
    return (doc && resumeDocumentToText(doc).trim()) || null;
  }
  const roast = await client.query(api.cvRoasts.getById, { id: source.id });
  return roast?.cvContent?.trim() || null;
}

/** The CV choices `voiceInterviews.getInterviewContext` lists, with its own suggestion. */
export interface CvChoices {
  cvOptions: ReadonlyArray<{ kind: 'resume' | 'roast'; id: string; tailoredFor?: string }>;
  defaultCv: { kind: 'resume' | 'roast'; id: string } | null;
}

/**
 * The CV to use when the user has not picked one: a Mi CV tailored to the
 * chosen candidatura, else the server's suggestion (newest top-level Mi CV,
 * then any Mi CV, then a roast with text). Null when the user has no CV.
 */
export function defaultCvSource(choices: CvChoices | null | undefined, applicationId?: string | null): CvSource | null {
  if (!choices) return null;
  const tailored = applicationId
    ? choices.cvOptions.find((cv) => cv.kind === 'resume' && cv.tailoredFor === applicationId)
    : undefined;
  const pick = tailored ?? choices.defaultCv;
  if (!pick) return null;
  return pick.kind === 'resume'
    ? { kind: 'resume', id: pick.id as Id<'resumeDocuments'> }
    : { kind: 'roast', id: pick.id as Id<'cvRoasts'> };
}

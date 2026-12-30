import type { Id } from '../../../convex/_generated/dataModel';
import type { ResumeMaterialFormat } from '../../../convex/lib/resumeDocumentValidators';
import { checkFile, MATERIAL_FILE_RULE } from '@/lib/utils/upload-rules';
import { isCvPageUnreadable, MAX_CV_TEXT_CHARS, MIN_CV_TEXT_LENGTH } from './cv-text';

/**
 * CV intake in the browser: what a tool sends when the person brings a CV as a
 * file, pasted text or an earlier CV Roast, optionally with more documents
 * ("Mi material"). Text wins; a scanned CV (no text layer) falls back to its
 * first page as an image. Nothing but text or that image leaves the browser.
 */

export type ExtractSource =
  { kind: 'file'; file: File } | { kind: 'text'; text: string } | { kind: 'roast'; roastId: Id<'cvRoasts'> };

export type ExtractBody =
  { roastId: Id<'cvRoasts'> } | { cvText: string } | { cvImage: { base64: string; mediaType: 'image/jpeg' } };

export type ExtractSourceResult =
  | { ok: true; body: ExtractBody }
  | { ok: false; reason: 'parseFailed' | 'pageUnreadable' | 'tooShort'; error?: unknown };

/** The browser parsers (`lib/parsers/pdf-parser`); a seam so tests need no pdf.js. */
export interface CvReaders {
  parseCV: (file: File) => Promise<string>;
  extractPageImage: (file: File) => Promise<{ base64: string; mediaType: 'image/jpeg' } | null>;
}

export interface ExtractSourceDeps extends CvReaders {
  /** Original file of a roast analyzed from its image; null when the roast has text. */
  getScannedRoastFile: (roastId: Id<'cvRoasts'>) => Promise<{ url: string; contentType: string } | null>;
  fetchFile: (url: string) => Promise<Blob>;
}

async function pageImage(file: File, readers: CvReaders): Promise<ExtractBody | null> {
  try {
    const image = await readers.extractPageImage(file);
    return image ? { cvImage: { base64: image.base64, mediaType: image.mediaType } } : null;
  } catch {
    return null;
  }
}

/**
 * The body for /api/resume/extract: the CV text when it has enough, else its
 * first page as an image, including a scanned CV reached from a roast, whose
 * stored text is empty.
 */
export async function resolveExtractSource(
  source: ExtractSource,
  deps: ExtractSourceDeps,
): Promise<ExtractSourceResult> {
  if (source.kind === 'roast') {
    const scanned = await deps.getScannedRoastFile(source.roastId);
    if (!scanned) return { ok: true, body: { roastId: source.roastId } };
    const blob = await deps.fetchFile(scanned.url);
    const body = await pageImage(new File([blob], 'cv', { type: scanned.contentType }), deps);
    return body ? { ok: true, body } : { ok: false, reason: 'tooShort' };
  }

  if (source.kind === 'text') {
    const cvText = source.text.trim().slice(0, MAX_CV_TEXT_CHARS);
    return cvText.length >= MIN_CV_TEXT_LENGTH ? { ok: true, body: { cvText } } : { ok: false, reason: 'tooShort' };
  }

  let cvText = '';
  let parseError: unknown;
  try {
    cvText = await deps.parseCV(source.file);
  } catch (err) {
    if (isCvPageUnreadable(err)) return { ok: false, reason: 'pageUnreadable', error: err };
    parseError = err;
  }
  if (cvText.trim().length >= MIN_CV_TEXT_LENGTH)
    return { ok: true, body: { cvText: cvText.slice(0, MAX_CV_TEXT_CHARS) } };

  const body = await pageImage(source.file, deps);
  if (body) return { ok: true, body };
  return parseError ? { ok: false, reason: 'parseFailed', error: parseError } : { ok: false, reason: 'tooShort' };
}

export type MaterialFormat = Exclude<ResumeMaterialFormat, 'note'>;

export interface MaterialRead {
  title: string;
  format: MaterialFormat;
  text: string;
}

/**
 * The text of one material file: text files as they are, PDF and DOCX through
 * `parseDocument` (the CV parser). Throws `type` or `size` for a file
 * `MATERIAL_FILE_RULE` refuses.
 */
export async function readMaterialFile(
  file: File,
  parseDocument: (file: File) => Promise<string>,
): Promise<MaterialRead> {
  const check = checkFile(file, MATERIAL_FILE_RULE);
  if (!check.valid) throw new Error(check.reason);
  const text = check.format === 'md' || check.format === 'txt' ? await file.text() : await parseDocument(file);
  return { title: file.name, format: check.format, text: text.trim() };
}

/**
 * A CV file chosen together with more documents, as one extraction source:
 * each document under its file name, the CV first so its structure wins,
 * capped at what the extraction takes. When the CV itself has no readable
 * text (a scan) the source is the CV file alone, so its page image is used.
 * `extras` are the other documents as read (null when unreadable), for "Mi
 * material".
 */
export async function combineCvWithMaterial(
  cv: File,
  extraFiles: File[],
  parseDocument: (file: File) => Promise<string>,
): Promise<{ source: ExtractSource; extras: Array<{ file: string; read: MaterialRead | null }> }> {
  const read: Array<MaterialRead | null> = [];
  for (const file of [cv, ...extraFiles]) {
    try {
      const item = await readMaterialFile(file, parseDocument);
      read.push(item.text ? item : null);
    } catch {
      read.push(null);
    }
  }
  const extras = extraFiles.map((file, i) => ({ file: file.name, read: read[i + 1] }));
  if (!read[0]) return { source: { kind: 'file', file: cv }, extras };

  const combined = read
    .filter((item): item is MaterialRead => item !== null)
    .map((item) => `### ${item.title}\n${item.text}`)
    .join('\n\n')
    .slice(0, MAX_CV_TEXT_CHARS)
    .trim();
  const source: ExtractSource =
    combined.length >= MIN_CV_TEXT_LENGTH ? { kind: 'text', text: combined } : { kind: 'file', file: cv };
  return { source, extras };
}

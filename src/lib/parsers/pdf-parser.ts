import { CV_PAGE_UNREADABLE, MIN_CV_TEXT_LENGTH } from '@/lib/resume/cv-text';
import { CV_FILE_RULE, checkFile, fileFormat, maxMb } from '@/lib/utils/upload-rules';
import { loadPdfJs } from './pdfjs';

/** Kept for importers outside the CV intake (MCP, /api/resume/extract); the value lives in `lib/resume/cv-text`. */
export { MIN_CV_TEXT_LENGTH };

const Y_LINE_THRESHOLD = 5;
const COLUMN_GAP_THRESHOLD = 100;
const WORD_GAP_THRESHOLD = 5;
const MAX_PDF_PAGES = 50;

interface PositionedText {
  str: string;
  x: number;
  y: number;
  width: number;
}

function lineToText(line: PositionedText[]): string {
  let result = '';
  let lastEndX = 0;

  for (const item of line) {
    const gap = item.x - lastEndX;
    if (lastEndX > 0 && gap > COLUMN_GAP_THRESHOLD) {
      result += ' | ';
    } else if (lastEndX > 0 && gap > WORD_GAP_THRESHOLD) {
      result += ' ';
    }
    result += item.str;
    lastEndX = item.x + item.width;
  }

  return result;
}

async function parsePDF(file: File): Promise<string> {
  if (typeof window === 'undefined') {
    throw new Error('PDF parsing only available in browser');
  }

  const pdfjsLib = await loadPdfJs();
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
  try {
    const pdf = await loadingTask.promise;

    if (!pdf.numPages || pdf.numPages === 0) {
      throw new Error('PDF_NO_PAGES');
    }

    if (pdf.numPages > MAX_PDF_PAGES) {
      throw new Error('PDF_TOO_MANY_PAGES');
    }

    const textParts: string[] = [];
    let pageFailed = false;

    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      try {
        const page = await pdf.getPage(pageNumber);
        const content = await page.getTextContent();

        const items: PositionedText[] = (content?.items ?? [])
          .filter((item) => 'str' in item && 'transform' in item && typeof item.str === 'string')
          .map((item) => {
            const textItem = item as { str: string; transform: number[]; width: number };
            return {
              str: textItem.str,
              x: textItem.transform[4],
              y: textItem.transform[5],
              width: textItem.width ?? 0,
            };
          })
          .filter((item) => item.str.trim());

        if (!items.length) continue;

        items.sort((a, b) => {
          const yDiff = b.y - a.y;
          if (Math.abs(yDiff) > Y_LINE_THRESHOLD) return yDiff;
          return a.x - b.x;
        });

        const lines: PositionedText[][] = [];
        let currentLine: PositionedText[] = [];
        let lastY = items[0].y;

        for (const item of items) {
          if (Math.abs(item.y - lastY) > Y_LINE_THRESHOLD) {
            if (currentLine.length) lines.push(currentLine);
            currentLine = [];
            lastY = item.y;
          }
          currentLine.push(item);
        }
        if (currentLine.length) lines.push(currentLine);

        const pageText = lines.map(lineToText).join('\n');
        textParts.push(pageText);
      } catch {
        pageFailed = true;
      }
    }

    const result = textParts.join('\n\n---\n\n').trim();
    if (!result) {
      throw new Error('PDF_NO_TEXT');
    }
    if (pageFailed) {
      throw new Error(CV_PAGE_UNREADABLE);
    }

    return result;
  } finally {
    await loadingTask.destroy();
  }
}

async function parseDOCX(file: File): Promise<string> {
  const mammoth = await import('mammoth');
  const arrayBuffer = await file.arrayBuffer();
  const result = await mammoth.extractRawText({ arrayBuffer });
  return result.value;
}

/** The text of a CV file; PDF or DOCX is told from the file itself (extension, else MIME type). */
export async function parseCV(file: File): Promise<string> {
  const format = fileFormat(file, CV_FILE_RULE);
  if (format === 'pdf') return parsePDF(file);
  if (format === 'docx') return parseDOCX(file);
  throw new Error('UNSUPPORTED_FORMAT');
}

/** Largest CV upload accepted, in MB; the upload hints show the same number. */
export const MAX_CV_FILE_MB = maxMb(CV_FILE_RULE);

/** Why a CV file was refused; each is a key under `errors.validation` (`{maxMb}` for the size). */
export type CVFileError = 'cvFileType' | 'cvFileTooLarge';

/** `checkFile(file, CV_FILE_RULE)` worded as `errors.validation` keys. */
export function validateCVFile(file: File): { valid: true } | { valid: false; error: CVFileError } {
  const check = checkFile(file, CV_FILE_RULE);
  if (check.valid) return { valid: true };
  return { valid: false, error: check.reason === 'type' ? 'cvFileType' : 'cvFileTooLarge' };
}

async function extractPDFPageAsImage(file: File): Promise<{
  base64: string;
  mediaType: 'image/jpeg';
  totalPages: number;
} | null> {
  const scales = [1.5, 1.0, 0.75];
  const RENDER_TIMEOUT = 15000;
  const MAX_CANVAS_DIM = 4096;

  let loadingTask: import('pdfjs-dist/legacy/build/pdf.mjs').PDFDocumentLoadingTask | undefined;
  try {
    const pdfjsLib = await loadPdfJs();
    const arrayBuffer = await file.arrayBuffer();
    loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
    const pdf = await loadingTask.promise;

    if (!pdf.numPages) return null;

    // Reuse one document and page across lower-resolution render attempts.
    const page = await pdf.getPage(1);
    for (const scale of scales) {
      let canvas: HTMLCanvasElement | undefined;
      try {
        let viewport = page.getViewport({ scale });

        // Cap canvas dimensions to avoid browser limits on large scanned pages
        if (viewport.width > MAX_CANVAS_DIM || viewport.height > MAX_CANVAS_DIM) {
          const cappedScale = scale * Math.min(MAX_CANVAS_DIM / viewport.width, MAX_CANVAS_DIM / viewport.height);
          viewport = page.getViewport({ scale: cappedScale });
        }

        canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;

        const canvasContext = canvas.getContext('2d');
        if (!canvasContext) continue;

        const renderTask = page.render({ canvas, canvasContext, viewport });
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            renderTask.promise,
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error('PDF render timeout')), RENDER_TIMEOUT);
            }),
          ]);
        } catch (error) {
          // A timeout must stop rendering before its canvas is released/retried.
          renderTask.cancel();
          await renderTask.promise.catch(() => {});
          throw error;
        } finally {
          clearTimeout(timer);
        }

        const base64 = canvas.toDataURL('image/jpeg', 0.8).split(',')[1];
        if (!base64) continue;

        return { base64, mediaType: 'image/jpeg', totalPages: pdf.numPages };
      } catch {
        console.warn(`[pdf-parser] Image extraction failed at scale ${scale}`);
      } finally {
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
      }
    }
  } catch {
    return null;
  } finally {
    await loadingTask?.destroy();
  }

  return null;
}

async function extractDOCXPageAsImage(file: File): Promise<{
  base64: string;
  mediaType: 'image/jpeg';
  totalPages: number;
} | null> {
  let container: HTMLDivElement | undefined;
  let canvas: HTMLCanvasElement | undefined;
  try {
    const mammoth = await import('mammoth');
    const arrayBuffer = await file.arrayBuffer();
    const result = await mammoth.convertToHtml({ arrayBuffer });

    if (!result.value) return null;

    container = document.createElement('div');
    container.style.cssText = `
      position: absolute;
      left: -9999px;
      width: 800px;
      background: white;
      padding: 40px;
      font-family: system-ui, -apple-system, sans-serif;
    `;

    const DOMPurify = (await import('dompurify')).default;
    container.innerHTML = DOMPurify.sanitize(result.value);
    document.body.appendChild(container);

    const html2canvas = (await import('html2canvas')).default;
    canvas = await html2canvas(container, {
      scale: 1.5,
      useCORS: true,
      logging: false,
      backgroundColor: '#ffffff',
    });

    const base64 = canvas.toDataURL('image/jpeg', 0.8).split(',')[1];
    return { base64, mediaType: 'image/jpeg', totalPages: 1 };
  } catch {
    return null;
  } finally {
    container?.remove();
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

export async function extractCVPageAsImage(file: File): Promise<{
  base64: string;
  mediaType: 'image/jpeg';
  totalPages: number;
} | null> {
  if (typeof window === 'undefined') return null;

  const format = fileFormat(file, CV_FILE_RULE);
  if (format === 'pdf') return extractPDFPageAsImage(file);
  if (format === 'docx') return extractDOCXPageAsImage(file);
  return null;
}

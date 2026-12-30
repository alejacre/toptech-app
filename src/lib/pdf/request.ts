import 'server-only';

import { readBounded } from '@/lib/server/read-bounded';
import { safeFilenameBase } from '@/lib/utils/safe-filename';
import { pdfKindOf } from './kinds';
import type { PdfErrorCode, PdfRenderKind } from './types';

export const PDF_REQUEST_MAX_BYTES = 256 * 1024;

type PdfBodyReadResult =
  | { success: true; value: unknown }
  | { success: false; errorCode: Extract<PdfErrorCode, 'payloadTooLarge' | 'invalidPayload'>; status: 400 | 413 | 415 };

export async function readPdfJsonBody(request: Request): Promise<PdfBodyReadResult> {
  const contentType = request.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
  if (contentType !== 'application/json') {
    return { success: false, errorCode: 'invalidPayload', status: 415 };
  }

  const read = await readBounded(request, PDF_REQUEST_MAX_BYTES);
  if (!read.ok) {
    return read.reason === 'tooLarge'
      ? { success: false, errorCode: 'payloadTooLarge', status: 413 }
      : { success: false, errorCode: 'invalidPayload', status: 400 };
  }

  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(read.bytes);
    return { success: true, value: JSON.parse(text) as unknown };
  } catch {
    return { success: false, errorCode: 'invalidPayload', status: 400 };
  }
}

/** The `Content-Disposition` name: the requested one made safe, else the kind's fallback. */
export function createSafePdfFilename(filename: string, kind: PdfRenderKind): string {
  return `${safeFilenameBase(filename, pdfKindOf(kind).fallbackFilename)}.pdf`;
}

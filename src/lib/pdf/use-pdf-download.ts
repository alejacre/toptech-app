'use client';

import { useCallback, useRef, useState } from 'react';
import { saveBlob } from '@/lib/utils/save-blob';
import { PDF_ERROR_CODES, PDF_FILENAME_MAX_LENGTH, type PdfErrorCode, type PdfRenderRequest } from './types';

const PDF_ENDPOINT = '/api/pdf';
const FALLBACK_FILENAME = 'toptech-report.pdf';

class PdfDownloadError extends Error {
  constructor(readonly errorCode: PdfErrorCode) {
    super(errorCode);
  }
}

function isPdfErrorCode(value: unknown): value is PdfErrorCode {
  return typeof value === 'string' && PDF_ERROR_CODES.includes(value as PdfErrorCode);
}

function errorCodeForStatus(status: number): PdfErrorCode {
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'upgradeRequired';
  if (status === 413) return 'payloadTooLarge';
  if (status === 429) return 'rateLimited';
  if (status === 503) return 'serviceUnavailable';
  return 'downloadFailed';
}

async function getResponseErrorCode(response: Response): Promise<PdfErrorCode> {
  try {
    const body = (await response.json()) as { errorCode?: unknown };
    if (isPdfErrorCode(body.errorCode)) return body.errorCode;
  } catch {
    // Status-based mapping is the safe fallback for non-JSON middleware errors.
  }
  return errorCodeForStatus(response.status);
}

function getResponseFilename(response: Response): string {
  const contentDisposition = response.headers.get('content-disposition');
  const match = contentDisposition?.match(/filename="([A-Za-z0-9_-]+\.pdf)"/i);
  return match?.[1] ?? FALLBACK_FILENAME;
}

export function usePdfDownload() {
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorCode, setErrorCode] = useState<PdfErrorCode | null>(null);
  const inFlight = useRef(false);

  /** Resolves true when the file reached the browser, false on any failure (reported via errorCode). */
  const downloadPdf = useCallback(async (request: PdfRenderRequest): Promise<boolean> => {
    if (inFlight.current) return false;

    inFlight.current = true;
    setIsGenerating(true);
    setErrorCode(null);

    try {
      const response = await fetch(PDF_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Callers build the name from 200-character fields (role, company,
        // CV name); the server sanitises it again, so trimming here only keeps
        // a long title from failing the whole export.
        body: JSON.stringify({ ...request, filename: request.filename.slice(0, PDF_FILENAME_MAX_LENGTH) }),
        cache: 'no-store',
        credentials: 'same-origin',
      });

      if (!response.ok) {
        throw new PdfDownloadError(await getResponseErrorCode(response));
      }

      const contentType = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase();
      if (contentType !== 'application/pdf') {
        throw new PdfDownloadError('downloadFailed');
      }

      saveBlob(await response.blob(), getResponseFilename(response));
      return true;
    } catch (error) {
      setErrorCode(error instanceof PdfDownloadError ? error.errorCode : 'downloadFailed');
      return false;
    } finally {
      inFlight.current = false;
      setIsGenerating(false);
    }
  }, []);

  return { downloadPdf, isGenerating, errorCode };
}

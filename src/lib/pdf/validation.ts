import 'server-only';

import { z } from 'zod';
import { isRecord } from '@/lib/utils/type-guards';
import { isPdfRenderKind, pdfKindOf } from './kinds';
import { pdfFilenameSchema } from './payload-schemas';
import type { PdfRenderRequest } from './types';

type PdfValidationResult =
  { success: true; data: PdfRenderRequest } | { success: false; reason: 'unsupportedKind' | 'invalidPayload' };

/** A /api/pdf descriptor checked against its kind's bounds (`PDF_KINDS`); unknown top-level keys refuse it. */
export function validatePdfRenderRequest(value: unknown): PdfValidationResult {
  if (!isRecord(value)) return { success: false, reason: 'invalidPayload' };
  if (!isPdfRenderKind(value.kind)) {
    return { success: false, reason: 'kind' in value ? 'unsupportedKind' : 'invalidPayload' };
  }
  const parsed = z
    .strictObject({
      kind: z.literal(value.kind),
      filename: pdfFilenameSchema,
      payload: pdfKindOf(value.kind).payload,
    })
    .safeParse(value);
  if (!parsed.success) return { success: false, reason: 'invalidPayload' };
  return { success: true, data: parsed.data as PdfRenderRequest };
}

import 'server-only';

import { renderToBuffer } from '@react-pdf/renderer';
import { registerPdfFonts } from './fonts';
import { pdfKindOf } from './kinds';
import type { PdfRenderRequest } from './types';

export async function renderPdfToBuffer(request: PdfRenderRequest): Promise<Buffer> {
  registerPdfFonts();
  // The validated request pairs each kind with its own payload.
  return renderToBuffer(pdfKindOf(request.kind).render(request.payload as never));
}

// @vitest-environment node
//
// The renderer is a `server-only` module and pdfkit branches on
// `src instanceof Uint8Array`. Under jsdom that check fails for a Node Buffer
// (different realm), so pdfkit treats image bytes as a filename. Run this in the
// same environment production uses.
import { describe, expect, it, vi } from 'vitest';
import { ALL_PDF_REQUESTS, PDF_REQUESTS } from '../../../helpers/pdf-fixtures';

vi.mock('server-only', () => ({}));

import { renderPdfToBuffer } from '@/lib/pdf/renderer';

describe('server PDF renderer smoke test', () => {
  it.each(ALL_PDF_REQUESTS.map((request) => [request.kind, request] as const))(
    'renders a real %s PDF buffer with local fonts and assets',
    async (_kind, request) => {
      const buffer = await renderPdfToBuffer(request);

      expect(Buffer.isBuffer(buffer)).toBe(true);
      expect(buffer.subarray(0, 5).toString()).toBe('%PDF-');
      expect(buffer.byteLength).toBeGreaterThan(1_000);
    },
  );
});

describe('PDF renderer with optional legacy fields absent', () => {
  it('renders salary, mock-interview and saved Brand Boost PDFs from older row shapes', async () => {
    const salary = structuredClone(PDF_REQUESTS.salary);
    delete salary.payload.result.narrative;
    delete salary.payload.result.disclaimer;
    const mockInterview = structuredClone(PDF_REQUESTS.mockInterview);
    delete mockInterview.payload.result.deliveryTips;

    const brandBoost = structuredClone(PDF_REQUESTS.brandBoost);
    brandBoost.payload.result.rewrites!.headlines = ['Analytics leader | Marketplace strategy'];

    for (const request of [salary, mockInterview, brandBoost]) {
      const buffer = await renderPdfToBuffer(request);
      expect(buffer.subarray(0, 5).toString()).toBe('%PDF-');
    }
  });
});

describe('CV PDF Central European names', () => {
  it('embeds the latin-ext Montserrat fallback for names and headings outside the latin subset', async () => {
    const request = PDF_REQUESTS.resumeDocument;
    const latinOnly = await renderPdfToBuffer(request);
    const centralEuropean = await renderPdfToBuffer({
      ...request,
      payload: {
        ...request.payload,
        result: {
          ...request.payload.result,
          header: { ...request.payload.result.header, name: 'Łukasz Ściński-Gönül Ştefănescu Ğő' },
          experiences: [{ ...request.payload.result.experiences[0], role: 'Inżynier, Kraków' }],
          summary: 'Łódź, Gdańsk, Đakovo, Ħamrun.',
        },
      },
    });

    const embeddedFonts = (buffer: Buffer) =>
      [...buffer.toString('latin1').matchAll(/\/BaseFont\s*\/([A-Z]{6}\+[^\s/>]+)/gu)].map((match) => match[1]);
    // The latin-only CV embeds no fallback; the Central European one embeds one
    // more Montserrat subset per weight it uses (name and heading 700, role 600).
    expect(embeddedFonts(centralEuropean).length).toBeGreaterThan(embeddedFonts(latinOnly).length);
  });
});

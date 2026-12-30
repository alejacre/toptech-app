// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { ALL_PDF_REQUESTS } from '../../../helpers/pdf-fixtures';

const mocks = vi.hoisted(() => ({
  registerPdfFonts: vi.fn(),
  renderToBuffer: vi.fn().mockResolvedValue(Buffer.from('%PDF-test')),
}));

vi.mock('server-only', () => ({}));
vi.mock('@/lib/pdf/fonts', () => ({ registerPdfFonts: mocks.registerPdfFonts }));
vi.mock('@react-pdf/renderer', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@react-pdf/renderer')>()),
  renderToBuffer: mocks.renderToBuffer,
}));

import { renderPdfToBuffer } from '@/lib/pdf/renderer';
import { CvRoastPdf } from '@/lib/pdf/templates/cv-roast-pdf';
import { ResumeDocumentPdf } from '@/lib/pdf/templates/resume-document-pdf';
import { SalaryPdf } from '@/lib/pdf/templates/salary-pdf';
import { LinkedInPdf } from '@/lib/pdf/templates/linkedin-pdf';
import { CoverLetterPdf } from '@/lib/pdf/templates/cover-letter-pdf';
import { MockInterviewPdf } from '@/lib/pdf/templates/mock-interview-pdf';

const EXPECTED_TEMPLATE = {
  cvRoast: CvRoastPdf,
  resumeDocument: ResumeDocumentPdf,
  salary: SalaryPdf,
  brandBoost: LinkedInPdf,
  coverLetter: CoverLetterPdf,
  mockInterview: MockInterviewPdf,
};

describe('renderPdfToBuffer', () => {
  beforeEach(() => {
    mocks.renderToBuffer.mockClear();
    mocks.registerPdfFonts.mockClear();
  });

  it.each(ALL_PDF_REQUESTS.map((request) => [request.kind, request] as const))(
    'dispatches %s to its server template and renderToBuffer',
    async (kind, request) => {
      const result = await renderPdfToBuffer(request);
      const document = mocks.renderToBuffer.mock.calls[0][0] as ReactElement;

      expect(result).toEqual(Buffer.from('%PDF-test'));
      expect(mocks.registerPdfFonts).toHaveBeenCalledOnce();
      expect(document.type).toBe(EXPECTED_TEMPLATE[kind]);
      expect(document.props).toEqual(request.payload);
    },
  );
});

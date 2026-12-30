import 'server-only';

import type { ReactElement } from 'react';
import type { DocumentProps } from '@react-pdf/renderer';
import type { z } from 'zod';
import { CvRoastPdf } from './templates/cv-roast-pdf';
import { ResumeDocumentPdf } from './templates/resume-document-pdf';
import { SalaryPdf } from './templates/salary-pdf';
import { LinkedInPdf } from './templates/linkedin-pdf';
import { CoverLetterPdf } from './templates/cover-letter-pdf';
import { MockInterviewPdf } from './templates/mock-interview-pdf';
import { PDF_PAYLOAD_SCHEMAS } from './payload-schemas';
import { PDF_KIND_META, type PdfRenderKind, type PdfRenderRequest } from './types';

type PayloadOf<K extends PdfRenderKind> = Extract<PdfRenderRequest, { kind: K }>['payload'];

export interface PdfKind<K extends PdfRenderKind> {
  payload: z.ZodType<PayloadOf<K>>;
  render: (payload: PayloadOf<K>) => ReactElement<DocumentProps>;
  /** See `PDF_KIND_META`. */
  fallbackFilename: string;
  free: boolean;
}

/** Everything /api/pdf knows about each kind. A kind missing here does not compile. */
const PDF_KINDS: { [K in PdfRenderKind]: PdfKind<K> } = {
  cvRoast: {
    payload: PDF_PAYLOAD_SCHEMAS.cvRoast,
    render: (payload) => <CvRoastPdf {...payload} />,
    ...PDF_KIND_META.cvRoast,
  },
  resumeDocument: {
    payload: PDF_PAYLOAD_SCHEMAS.resumeDocument,
    render: (payload) => <ResumeDocumentPdf {...payload} />,
    ...PDF_KIND_META.resumeDocument,
  },
  salary: {
    payload: PDF_PAYLOAD_SCHEMAS.salary,
    render: (payload) => <SalaryPdf {...payload} />,
    ...PDF_KIND_META.salary,
  },
  brandBoost: {
    payload: PDF_PAYLOAD_SCHEMAS.brandBoost,
    render: (payload) => <LinkedInPdf {...payload} />,
    ...PDF_KIND_META.brandBoost,
  },
  coverLetter: {
    payload: PDF_PAYLOAD_SCHEMAS.coverLetter,
    render: (payload) => <CoverLetterPdf {...payload} />,
    ...PDF_KIND_META.coverLetter,
  },
  mockInterview: {
    payload: PDF_PAYLOAD_SCHEMAS.mockInterview,
    render: (payload) => <MockInterviewPdf {...payload} />,
    ...PDF_KIND_META.mockInterview,
  },
};

export function isPdfRenderKind(value: unknown): value is PdfRenderKind {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(PDF_KINDS, value);
}

/** The kind's record, typed for its own request (TypeScript cannot correlate the union by itself). */
export function pdfKindOf<K extends PdfRenderKind>(kind: K): PdfKind<K> {
  return PDF_KINDS[kind] as PdfKind<K>;
}

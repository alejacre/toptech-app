// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { Children, isValidElement, type ReactNode } from 'react';

vi.mock('server-only', () => ({}));

import { ResumeDocumentPdf } from '@/lib/pdf/templates/resume-document-pdf';
import { RESUME_DOCUMENT_COPY as RESUME_DOCUMENT_PDF_COPY } from '@/lib/resume/document-copy';
import { PDF_REQUESTS } from '../../../helpers/pdf-fixtures';

function collectText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!isValidElement<{ children?: ReactNode }>(node)) return '';
  return Children.toArray(node.props.children).map(collectText).join(' ');
}

const payload = PDF_REQUESTS.resumeDocument.payload;

describe('ATS resume PDF', () => {
  it.each(['es', 'en', 'fr', 'it'] as const)('titles every section in %s', (locale) => {
    const text = collectText(ResumeDocumentPdf({ ...payload, locale }));
    const copy = RESUME_DOCUMENT_PDF_COPY[locale];
    for (const heading of [copy.summary, copy.experience, copy.education, copy.skills, copy.languages]) {
      expect(text).toContain(heading);
    }
    // Present-tense end date is localized too (the fixture's job has no end).
    expect(text).toContain(copy.present);
    expect(text).not.toContain(RESUME_DOCUMENT_PDF_COPY[locale === 'en' ? 'es' : 'en'].experience);
  });

  it('keeps contact details as plain text and skips empty sections', () => {
    const text = collectText(ResumeDocumentPdf(payload));
    expect(text).toContain('ada@example.com');
    expect(text).toContain('Publications');
    expect(text).not.toContain(RESUME_DOCUMENT_PDF_COPY.en.certifications);
  });

  it('orders a student CV education first', () => {
    const text = collectText(ResumeDocumentPdf({ ...payload, locale: 'en', careerLevel: 'student' }));
    const copy = RESUME_DOCUMENT_PDF_COPY.en;
    expect(text.indexOf(copy.education)).toBeLessThan(text.indexOf(copy.experience));
  });

  it('renders the modern template with the same text as the classic one', () => {
    const classic = collectText(ResumeDocumentPdf({ ...payload, locale: 'en' }));
    const modern = collectText(ResumeDocumentPdf({ ...payload, locale: 'en', template: 'modern' }));
    expect(modern).toBe(classic);
  });
});

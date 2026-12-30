// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { Children, isValidElement, type ReactNode } from 'react';

vi.mock('server-only', () => ({}));

import { LOCALES as PDF_LOCALES } from '@/i18n/locales';
import type { PdfLocale } from '@/lib/pdf/types';
import { CV_ROAST_PDF_COPY, CvRoastPdf } from '@/lib/pdf/templates/cv-roast-pdf';
import { MOCK_INTERVIEW_PDF_COPY, MockInterviewPdf } from '@/lib/pdf/templates/mock-interview-pdf';
import { COVER_LETTER_PDF_COPY, CoverLetterPdf } from '@/lib/pdf/templates/cover-letter-pdf';
import { LINKEDIN_PDF_COPY, LinkedInPdf } from '@/lib/pdf/templates/linkedin-pdf';
import { PDF_REQUESTS } from '../../../helpers/pdf-fixtures';

function collectText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!isValidElement<{ children?: ReactNode; label?: string; title?: string }>(node)) return '';
  const own = [node.props.label, node.props.title].filter((v): v is string => typeof v === 'string');
  return [...own, ...Children.toArray(node.props.children).map(collectText)].join(' ');
}

/** Strings only the Spanish table uses; any of them in a non-Spanish render means a hardcoded label survived. */
const SPANISH_ONLY = {
  cvRoast: [
    'Metodología',
    'Compatibilidad ATS',
    'Primera impresión',
    'Análisis por sección',
    'Perspectiva del Recruiter',
  ],
  mockInterview: ['Desglose', 'Contenido', 'Estructura', 'Fit con la empresa', 'Respuesta mejorada', 'Plan de acción'],
  coverLetter: ['Carta', 'Puntos clave alineados', 'Sugerencias adicionales'],
  brandBoost: [
    'Primera impresión',
    'Atractivo para recruiters',
    'Análisis por sección',
    'Fortalezas:',
    'Rewrites sugeridos',
  ],
} as const;

const NON_SPANISH = PDF_LOCALES.filter((locale): locale is Exclude<PdfLocale, 'es'> => locale !== 'es');

type Case = {
  kind: keyof typeof SPANISH_ONLY;
  render: (locale?: PdfLocale) => ReactNode;
  headings: (locale: PdfLocale) => string[];
  /** A user-authored string from the fixture that must survive every locale untranslated. */
  sample: string;
};

const CASES: Case[] = [
  {
    kind: 'cvRoast',
    render: (locale) => CvRoastPdf({ ...PDF_REQUESTS.cvRoast.payload, locale }),
    sample: PDF_REQUESTS.cvRoast.payload.result.sixSecondVerdict,
    headings: (locale) => {
      const c = CV_ROAST_PDF_COPY[locale];
      return [
        c.methodology,
        c.atsCompatibility,
        c.sectionAnalysis,
        c.hardTruths,
        c.recruiterPerspective,
        c.impact.high,
      ];
    },
  },
  {
    kind: 'mockInterview',
    render: (locale) => MockInterviewPdf({ ...PDF_REQUESTS.mockInterview.payload, locale }),
    sample: PDF_REQUESTS.mockInterview.payload.result.verdict,
    headings: (locale) => {
      const c = MOCK_INTERVIEW_PDF_COPY[locale];
      return [c.breakdown, c.content, c.structure, c.companyFit, c.improvedResponse, c.actionPlan, c.deliveryTips];
    },
  },
  {
    kind: 'coverLetter',
    render: (locale) => CoverLetterPdf({ ...PDF_REQUESTS.coverLetter.payload, locale }),
    sample: 'Dear hiring team,',
    headings: (locale) => {
      const c = COVER_LETTER_PDF_COPY[locale];
      return [c.letter, c.keyMatches, c.suggestions];
    },
  },
  {
    kind: 'brandBoost',
    render: (locale) => LinkedInPdf({ ...PDF_REQUESTS.brandBoost.payload, locale }),
    sample: PDF_REQUESTS.brandBoost.payload.result.sevenSecondVerdict,
    headings: (locale) => {
      const c = LINKEDIN_PDF_COPY[locale];
      return [
        c.firstImpression,
        c.recruiterAppeal,
        c.visualAnalysis,
        c.sectionAnalysis,
        c.strengths,
        c.rewrites,
        c.industryLevel.above,
        c.topPerformersLevel.competitive,
        c.focusLabel.search,
      ];
    },
  },
];

describe.each(CASES)('$kind PDF copy', ({ kind, render, headings, sample }) => {
  it('keeps the original Spanish headings by default and for es', () => {
    for (const text of [collectText(render()), collectText(render('es'))]) {
      for (const heading of headings('es')) expect(text).toContain(heading);
      for (const heading of SPANISH_ONLY[kind]) expect(text).toContain(heading);
    }
  });

  it.each(NON_SPANISH)('renders every label from the %s table with no Spanish left over', (locale) => {
    const text = collectText(render(locale));
    for (const heading of headings(locale)) expect(text).toContain(heading);
    for (const spanish of SPANISH_ONLY[kind]) expect(text).not.toContain(spanish);
  });

  it.each(PDF_LOCALES)('keeps the user content untouched in %s', (locale) => {
    expect(collectText(render(locale))).toContain(sample);
  });
});

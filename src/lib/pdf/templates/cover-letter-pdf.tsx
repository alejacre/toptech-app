import { Document, Page, Text } from '@react-pdf/renderer';
import { pdfStyles } from '../styles';
import { PDF_FEATURE_COLORS } from '../colors';
import { PdfHeader } from '../components/pdf-header';
import { PdfFooter } from '../components/pdf-footer';
import { PdfCard } from '../components/pdf-card';
import { PdfSectionCard } from '../components/pdf-section-card';
import { PdfSectionTitle } from '../components/pdf-section-title';
import { PdfBulletList } from '../components/pdf-bullet-list';
import type { CoverLetterPdfResult, PdfLocale } from '../types';

interface CoverLetterPdfProps {
  result: CoverLetterPdfResult;
  company?: string;
  role?: string;
  locale?: PdfLocale;
}

export interface CoverLetterPdfCopy {
  letter: string;
  keyMatches: string;
  suggestions: string;
}

export const COVER_LETTER_PDF_COPY: Record<PdfLocale, CoverLetterPdfCopy> = {
  es: {
    letter: 'Carta',
    keyMatches: 'Puntos clave alineados',
    suggestions: 'Sugerencias adicionales',
  },
  en: {
    letter: 'Letter',
    keyMatches: 'Key matches',
    suggestions: 'Additional suggestions',
  },
  fr: {
    letter: 'Lettre',
    keyMatches: 'Points clés alignés',
    suggestions: 'Suggestions supplémentaires',
  },
  it: {
    letter: 'Lettera',
    keyMatches: 'Punti chiave allineati',
    suggestions: 'Suggerimenti aggiuntivi',
  },
};

export function CoverLetterPdf({ result, company, role, locale = 'es' }: CoverLetterPdfProps) {
  const tone = PDF_FEATURE_COLORS.coverLetter;
  const copy = COVER_LETTER_PDF_COPY[locale] ?? COVER_LETTER_PDF_COPY.es;
  const subtitle = [role, company].filter(Boolean).join(' — ');

  return (
    <Document language={locale}>
      <Page size="A4" style={pdfStyles.page}>
        <PdfHeader featureKey="coverLetter" subtitle={subtitle || undefined} locale={locale} />

        {/* Letter content */}
        <PdfSectionTitle tone={tone}>{copy.letter}</PdfSectionTitle>
        <PdfCard tone={tone} style={{ paddingVertical: 14, paddingHorizontal: 16 }}>
          {result.letter.split('\n').map((paragraph, i) => (
            <Text key={i} style={[pdfStyles.body, { marginBottom: paragraph ? 6 : 3 }]}>
              {paragraph}
            </Text>
          ))}
        </PdfCard>

        {/* Key matches */}
        {result.keyMatches.length > 0 && (
          <PdfSectionCard title={copy.keyMatches} tone={tone}>
            <PdfBulletList items={result.keyMatches} bulletColor={tone.fill} />
          </PdfSectionCard>
        )}

        {/* Suggestions */}
        {result.suggestions.length > 0 && (
          <PdfSectionCard title={copy.suggestions} tone={tone}>
            <PdfBulletList items={result.suggestions} bulletColor={tone.fill} />
          </PdfSectionCard>
        )}

        <PdfFooter locale={locale} />
      </Page>
    </Document>
  );
}

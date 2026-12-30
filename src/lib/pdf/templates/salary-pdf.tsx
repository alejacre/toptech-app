import { Document, Page, View, Text } from '@react-pdf/renderer';
import { pdfStyles } from '../styles';
import { PDF_FEATURE_COLORS, PDF_BASE_COLORS } from '../colors';
import { PdfHeader } from '../components/pdf-header';
import { PdfFooter } from '../components/pdf-footer';
import { PdfCard } from '../components/pdf-card';
import { PdfSectionCard } from '../components/pdf-section-card';
import { PdfSectionTitle } from '../components/pdf-section-title';
import { PdfBulletList } from '../components/pdf-bullet-list';
import type { SalaryPdfResult } from '../types';
import type { CurrencyCode, PayPeriod, SalaryCountryCode } from '@/lib/constants/form-options';
import type { SupportedLocale } from '@/lib/ai/prompts/cv-roast-prompts';
import { DEFAULT_PAY_PERIOD, DEFAULT_SALARY_COUNTRY_CODE, type SalaryLocale } from '@/lib/salary/config';
import { formatSalaryAmount } from '@/lib/salary/format';

interface SalaryPdfProps {
  result: SalaryPdfResult;
  targetRole?: string;
  countryCode?: SalaryCountryCode;
  currencyCode?: CurrencyCode;
  payPeriod?: PayPeriod;
  currentSalary?: number;
  locale?: SupportedLocale;
}

const COPY: Record<
  SupportedLocale,
  {
    baseSalary: string;
    currentBaseSalary: string;
    totalComp: string;
    byCompanyType: string;
    negotiationTips: string;
    marketContext: string;
  }
> = {
  es: {
    baseSalary: 'Salario base estimado',
    currentBaseSalary: 'Salario base actual',
    totalComp: 'Compensación total',
    byCompanyType: 'Por tipo de empresa',
    negotiationTips: 'Tips de negociación',
    marketContext: 'Contexto de mercado',
  },
  en: {
    baseSalary: 'Estimated base salary',
    currentBaseSalary: 'Current base salary',
    totalComp: 'Total compensation',
    byCompanyType: 'By company type',
    negotiationTips: 'Negotiation tips',
    marketContext: 'Market context',
  },
  fr: {
    baseSalary: 'Salaire de base estimé',
    currentBaseSalary: 'Salaire de base actuel',
    totalComp: 'Rémunération totale',
    byCompanyType: "Par type d'entreprise",
    negotiationTips: 'Conseils de négociation',
    marketContext: 'Contexte du marché',
  },
  it: {
    baseSalary: 'Stipendio base stimato',
    currentBaseSalary: 'Stipendio base attuale',
    totalComp: 'Retribuzione totale',
    byCompanyType: 'Per tipo di azienda',
    negotiationTips: 'Consigli di negoziazione',
    marketContext: 'Contesto di mercato',
  },
};

export function formatSalary(
  n: number,
  currencyCode: CurrencyCode,
  locale: SupportedLocale,
  countryCode: SalaryCountryCode = DEFAULT_SALARY_COUNTRY_CODE,
  payPeriod: PayPeriod = DEFAULT_PAY_PERIOD,
): string {
  return formatSalaryAmount(n, {
    countryCode,
    currencyCode,
    payPeriod,
    locale: locale as SalaryLocale,
  });
}

export function SalaryPdf({
  result,
  targetRole,
  countryCode = DEFAULT_SALARY_COUNTRY_CODE,
  currencyCode = 'EUR',
  payPeriod = DEFAULT_PAY_PERIOD,
  currentSalary,
  locale = 'es',
}: SalaryPdfProps) {
  const tone = PDF_FEATURE_COLORS.salary;
  const copy = COPY[locale];

  return (
    <Document>
      <Page size="A4" style={pdfStyles.page}>
        <PdfHeader featureKey="salary" subtitle={targetRole} locale={locale} />

        {/* Range overview */}
        <PdfCard style={{ ...pdfStyles.overviewCard, paddingVertical: 20 }}>
          <Text style={pdfStyles.muted}>{copy.baseSalary}</Text>
          <View style={[pdfStyles.row, { gap: 12, marginTop: 8, alignItems: 'baseline' }]}>
            <Text style={{ fontSize: 11, color: PDF_BASE_COLORS.muted }}>
              {formatSalary(result.baseRange.low, currencyCode, locale, countryCode, payPeriod)}
            </Text>
            <Text style={{ fontWeight: 800, fontSize: 28, color: tone.text }}>
              {formatSalary(result.baseRange.median, currencyCode, locale, countryCode, payPeriod)}
            </Text>
            <Text style={{ fontSize: 11, color: PDF_BASE_COLORS.muted }}>
              {formatSalary(result.baseRange.high, currencyCode, locale, countryCode, payPeriod)}
            </Text>
          </View>
          <View style={pdfStyles.spacer} />
          {currentSalary !== undefined && (
            <Text style={pdfStyles.muted}>
              {copy.currentBaseSalary}: {formatSalary(currentSalary, currencyCode, locale, countryCode, payPeriod)}
            </Text>
          )}
          <Text style={pdfStyles.muted}>
            {copy.totalComp}: {formatSalary(result.totalCompRange.low, currencyCode, locale, countryCode, payPeriod)} –{' '}
            {formatSalary(result.totalCompRange.high, currencyCode, locale, countryCode, payPeriod)}
          </Text>
        </PdfCard>

        {/* By company type */}
        <PdfSectionTitle tone={tone}>{copy.byCompanyType}</PdfSectionTitle>
        {result.byCompanyType.map((ct, i) => (
          <PdfCard key={i} tone={tone} wrap={false}>
            <Text style={[pdfStyles.h3, { marginBottom: 2 }]}>{ct.type}</Text>
            <Text style={{ fontWeight: 700, fontSize: 12, color: tone.text, marginBottom: 4 }}>
              {formatSalary(ct.baseRange.low, currencyCode, locale, countryCode, payPeriod)} –{' '}
              {formatSalary(ct.baseRange.high, currencyCode, locale, countryCode, payPeriod)}
            </Text>
            <Text style={pdfStyles.body}>{ct.notes}</Text>
          </PdfCard>
        ))}

        {/* Negotiation tips */}
        <PdfSectionCard title={copy.negotiationTips} tone={tone}>
          <PdfBulletList items={result.negotiationTips} bulletColor={tone.fill} />
        </PdfSectionCard>

        {/* Market context */}
        <PdfSectionCard title={copy.marketContext} tone={tone}>
          <Text style={pdfStyles.body}>{result.marketContext}</Text>
          {result.narrative ? (
            <>
              <View style={pdfStyles.spacerSm} />
              <Text style={pdfStyles.body}>{result.narrative}</Text>
            </>
          ) : null}
        </PdfSectionCard>

        {/* Equity */}
        {result.equityContext && (
          <PdfSectionCard title="Equity" tone={tone}>
            <Text style={pdfStyles.body}>{result.equityContext}</Text>
          </PdfSectionCard>
        )}

        {/* Disclaimer */}
        {result.disclaimer ? (
          <View style={{ marginTop: 8 }}>
            <Text style={pdfStyles.muted}>{result.disclaimer}</Text>
          </View>
        ) : null}

        <PdfFooter locale={locale} />
      </Page>
    </Document>
  );
}

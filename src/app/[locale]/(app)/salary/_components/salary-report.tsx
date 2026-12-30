'use client';

import { useTranslations } from 'next-intl';
import type { SalaryFormData, SalaryInsightsResponse } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { ResultsHeader } from '@/components/shared/results-header';
import { NumberedList } from '@/components/shared/numbered-list';
import { ResultBlock } from '@/components/tools/result-block';
import { ContextualFeedback } from '@/components/shared/contextual-feedback';
import { DownloadPdfButton } from '@/components/shared/download-pdf-button';
import { RangeSection, CompaniesSection, NarrativeSection } from './result-sections';

type SalaryReportProps = {
  result: SalaryInsightsResponse;
  formData: SalaryFormData;
  onReset: () => void;
  analysisId?: string;
  /** Opened from the history: the button goes back instead of starting a new analysis, and it asks no feedback. */
  isHistoryView?: boolean;
};

/** The whole analysis on one page: range and negotiation tips open, every other part one tap away. */
export function SalaryReport({
  result,
  formData,
  onReset,
  analysisId,
  isHistoryView = false,
}: SalaryReportProps): React.ReactNode {
  const t = useTranslations('tools.salary.results');
  const tCommon = useTranslations('common.buttons');
  const { countryCode, currencyCode, payPeriod, currentSalary, role, location, locale } = formData;

  return (
    <div className="space-y-6">
      <ResultsHeader title="Salary Radar" subtitle={t('disclaimer')} />

      <RangeSection
        result={result}
        formData={{ role, location, currentSalary, countryCode, currencyCode, payPeriod }}
      />

      {result.negotiationTips.length > 0 && (
        <ResultBlock title={t('negotiationTips')} defaultOpen>
          <NumberedList items={result.negotiationTips} />
        </ResultBlock>
      )}

      {(result.narrative || result.equityContext) && (
        <ResultBlock title={t('referenceForNegotiation')}>
          <NarrativeSection
            narrative={result.narrative}
            equityContext={result.equityContext}
            disclaimer={result.disclaimer}
          />
        </ResultBlock>
      )}

      {result.byCompanyType.length > 0 && (
        <ResultBlock title={t('byCompanyType')}>
          <CompaniesSection
            byCompanyType={result.byCompanyType}
            countryCode={countryCode}
            currencyCode={currencyCode}
            payPeriod={payPeriod}
          />
        </ResultBlock>
      )}

      <ResultBlock title={t('marketContext')}>
        <p className="leading-relaxed text-foreground">{result.marketContext}</p>
      </ResultBlock>

      <DownloadPdfButton
        kind="salary"
        payload={{ result, targetRole: role, countryCode, currencyCode, payPeriod, currentSalary, locale }}
        filename={`salary-radar-${role}`}
      />
      {!isHistoryView && <ContextualFeedback feature="salaryRadar" analysisId={analysisId} />}

      <Button onClick={onReset} variant="outline" size="lg" className="w-full">
        {isHistoryView ? tCommon('back') : tCommon('analyzeAnother')}
      </Button>
    </div>
  );
}

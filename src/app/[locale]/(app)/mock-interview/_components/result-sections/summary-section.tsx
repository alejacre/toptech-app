'use client';

import { useLocale, useTranslations } from 'next-intl';
import { DownloadPdfButton } from '@/components/shared/download-pdf-button';
import { NumberedList } from '@/components/shared/numbered-list';
import type { MockInterviewResponse } from '@/lib/types';
import type { PdfLocale } from '@/lib/pdf/types';
import { ResultSectionHeader } from './result-section-header';

/** What to do next, how long to talk, and the report as a PDF. */
export function SummarySection({ result }: { result: MockInterviewResponse }): React.ReactNode {
  const t = useTranslations('tools.mockInterview.results');
  const locale = useLocale() as PdfLocale;
  const { actionItems, deliveryTips } = result;

  return (
    <div className="space-y-4">
      <ResultSectionHeader title={t('nextSteps')} />
      <NumberedList items={actionItems} />
      {deliveryTips && (
        <div>
          <h3 className="mb-1 font-bold text-foreground">{t('timing')}</h3>
          <p className="text-foreground">{deliveryTips}</p>
        </div>
      )}
      <DownloadPdfButton
        kind="mockInterview"
        payload={{ result, locale }}
        filename={`mock-interview-${result.overallScore}`}
      />
    </div>
  );
}

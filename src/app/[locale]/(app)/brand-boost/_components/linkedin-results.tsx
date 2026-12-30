'use client';

import { useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import type { LinkedInReviewResponse } from '@/lib/types';
import type { PdfLocale } from '@/lib/pdf/types';
import { Button } from '@/components/ui/button';
import { ResultsHeader } from '@/components/shared/results-header';
import { NumberedList } from '@/components/shared/numbered-list';
import { ResultBlock } from '@/components/tools/result-block';
import { ContextualFeedback } from '@/components/shared/contextual-feedback';
import { DownloadPdfButton } from '@/components/shared/download-pdf-button';
import { FreePreviewUpsell, LockedSlot } from '@/components/shared/free-preview-lock';
import { FREE_PREVIEW_BRAND_BOOST_PRIORITIES, type FreePreview } from '@/lib/billing/free-preview';
import {
  ScoreSection,
  VisualSection,
  KeywordsSection,
  BenchmarksSection,
  RewritesSection,
  SectionsSection,
  QuickWinsSection,
} from './result-sections';

/** What a free Brand Boost leaves for Pro, in report order. */
const LOCKED_PARTS = ['verdict', 'keywords', 'sections', 'rewrites'] as const;

interface LinkedInResultsProps {
  result: LinkedInReviewResponse;
  onReset: () => void;
  isHistoryView?: boolean;
  analysisId?: string;
  /** Free plan: the server kept only the score and the top priorities. */
  freePreview?: FreePreview;
}

/** What the full review adds to a free one. */
function LockedReport({ lockedCount }: { lockedCount: number }) {
  const t = useTranslations('tools.brandBoost.freePreview');
  return (
    <div className="space-y-3">
      <FreePreviewUpsell
        feature="linkedin"
        title={t('title')}
        body={
          lockedCount > 0
            ? t('bodyWithCount', { count: lockedCount })
            : t('body', { priorities: FREE_PREVIEW_BRAND_BOOST_PRIORITIES })
        }
        cta={t('cta')}
      />
      <ul className="space-y-2" aria-label={t('lockedListLabel')}>
        {LOCKED_PARTS.map((part) => (
          <li key={part}>
            <LockedSlot feature="linkedin" label={t(`locked.${part}`)} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Everything a full review holds besides the score and the quick wins, one collapsible block each. */
function FullReport({ result }: { result: LinkedInReviewResponse }) {
  const t = useTranslations('tools.brandBoost.results');
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({});
  const { rewrites, benchmarks, visualAnalysis, networkingTips } = result;

  return (
    <>
      <ResultBlock title={t('bySection')}>
        <SectionsSection
          sections={result.sections}
          expandedSections={expandedSections}
          onToggleSection={(name) => setExpandedSections((prev) => ({ ...prev, [name]: !prev[name] }))}
        />
      </ResultBlock>
      <ResultBlock title={t('keywords')}>
        <KeywordsSection keywordAnalysis={result.keywordAnalysis} keywordDensity={result.keywordDensity} />
      </ResultBlock>
      {rewrites && (
        <ResultBlock title={t('rewrites')}>
          <RewritesSection rewrites={rewrites} />
        </ResultBlock>
      )}
      {visualAnalysis && (
        <ResultBlock title={t('visualAnalysis')}>
          <VisualSection visualAnalysis={visualAnalysis} />
        </ResultBlock>
      )}
      {benchmarks && (
        <ResultBlock title={t('benchmarks')}>
          <BenchmarksSection benchmarks={benchmarks} />
        </ResultBlock>
      )}
      {networkingTips && networkingTips.length > 0 && (
        <ResultBlock title={t('networkingTips')}>
          <NumberedList items={networkingTips} />
        </ResultBlock>
      )}
    </>
  );
}

/** The whole review on one page: score and quick wins open, every other part one tap away. */
export function LinkedInResults({
  result,
  onReset,
  isHistoryView = false,
  analysisId,
  freePreview,
}: LinkedInResultsProps) {
  const t = useTranslations('tools.brandBoost.results');
  const tCommon = useTranslations('common.buttons');
  const locale = useLocale() as PdfLocale;

  return (
    <div className="space-y-6">
      <ResultsHeader title="Brand Boost" />

      <ScoreSection result={result} />

      {result.quickWins.length > 0 && (
        <ResultBlock title={t('quickWins')} collapsible={false}>
          <QuickWinsSection quickWins={result.quickWins} />
        </ResultBlock>
      )}

      {freePreview ? <LockedReport lockedCount={freePreview.lockedCount} /> : <FullReport result={result} />}

      {!isHistoryView && (
        <>
          <DownloadPdfButton
            kind="brandBoost"
            payload={{ result, locale }}
            filename={`brand-boost-${result.overallScore}`}
          />
          <ContextualFeedback feature="brandBoost" analysisId={analysisId} />
        </>
      )}

      <Button onClick={onReset} variant="outline" size="lg" className="w-full">
        {isHistoryView ? tCommon('back') : tCommon('analyzeAnother')}
      </Button>
    </div>
  );
}

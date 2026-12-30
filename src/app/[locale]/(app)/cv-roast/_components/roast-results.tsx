'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { CVRoastResponse } from '@/lib/types';
import type { Id } from '../../../../../../convex/_generated/dataModel';
import { ResultsHeader } from '@/components/shared/results-header';
import { ResultBlock } from '@/components/tools/result-block';
import { FreePreviewUpsell } from '@/components/shared/free-preview-lock';
import { FREE_PREVIEW_CV_ROAST_REWRITES, type FreePreview } from '@/lib/billing/free-preview';
import { PLAN_LIMITS_DISPLAY } from '@/lib/constants/billing';
import {
  ScoreSection,
  ResultActions,
  ATSSection,
  SectionsSection,
  QuickWinsSection,
  HardTruthsSection,
  RecruiterSection,
  ResultFooter,
} from './result-sections';

type RoastResultsProps = {
  result: CVRoastResponse;
  onReset: () => void;
  isHistoryView?: boolean;
  /** Role the roast was run for; the PDF report prints it. */
  targetRole?: string;
  // "Mi CV": open the document created from this roast, or offer to create one.
  roastId?: Id<'cvRoasts'>;
  resumeDocumentId?: Id<'resumeDocuments'> | null;
  /** The link-to-application offer, shown with the other next actions. */
  linkOffer?: React.ReactNode;
  /** Free plan: the rewrites the server left out of this roast. */
  freePreview?: FreePreview;
};

/**
 * The whole roast on one scrollable page: score, verdict and next actions on
 * top, the quick wins open, then every other section as a collapsible block.
 */
export function RoastResults({
  result,
  onReset,
  isHistoryView = false,
  targetRole,
  roastId,
  resumeDocumentId,
  linkOffer,
  freePreview,
}: RoastResultsProps) {
  const t = useTranslations('tools.cvRoast.results');
  const tPreview = useTranslations('tools.cvRoast.freePreview');
  const lockedQuickWins = new Set(freePreview?.lockedQuickWins ?? []);
  const lockedSections = new Set(freePreview?.lockedSections ?? []);
  // Quick wins start open (they are the point of the roast); CV sections start closed.
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(result.quickWins.map((_, i) => [`quickWin-${i}`, true])),
  );

  const toggleSection = (name: string) => {
    setExpandedSections((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  return (
    <div className="space-y-6">
      <ResultsHeader title="CV Roast" />

      <ScoreSection result={result} />

      <ResultActions
        result={result}
        targetRole={targetRole?.trim() || undefined}
        roastId={roastId}
        resumeDocumentId={resumeDocumentId}
        linkOffer={linkOffer}
      />

      {freePreview && freePreview.lockedCount > 0 && (
        <FreePreviewUpsell
          feature="cv"
          title={tPreview('title', { count: freePreview.lockedCount })}
          body={tPreview('body', { pro: PLAN_LIMITS_DISPLAY.pro.cvRoast, rewrites: FREE_PREVIEW_CV_ROAST_REWRITES })}
          cta={tPreview('cta')}
        />
      )}

      {result.quickWins.length > 0 && (
        <ResultBlock title={t('quickWins')} collapsible={false}>
          <QuickWinsSection
            quickWins={result.quickWins}
            expandedSections={expandedSections}
            onToggleSection={toggleSection}
            locked={lockedQuickWins}
          />
        </ResultBlock>
      )}

      <ResultBlock title={t('atsAnalysis')} defaultOpen>
        <ATSSection atsScore={result.atsScore} />
      </ResultBlock>

      <ResultBlock title={t('cvSections')} defaultOpen>
        <SectionsSection
          sections={result.sections}
          expandedSections={expandedSections}
          onToggleSection={toggleSection}
          locked={lockedSections}
        />
      </ResultBlock>

      <ResultBlock title={t('hardTruthsTitle')}>
        <HardTruthsSection hardTruths={result.hardTruths} />
      </ResultBlock>

      <ResultBlock title={t('recruiterPerspectiveTitle')}>
        <RecruiterSection recruiterPerspective={result.recruiterPerspective} />
      </ResultBlock>

      <ResultFooter isHistoryView={isHistoryView} onReset={onReset} analysisId={roastId} />
    </div>
  );
}

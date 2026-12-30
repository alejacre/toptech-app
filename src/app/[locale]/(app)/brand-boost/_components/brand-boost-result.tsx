'use client';

import type { FunctionReturnType } from 'convex/server';
import type { api } from '../../../../../../convex/_generated/api';
import type { LinkedInReviewResponse } from '@/lib/types';
import { LinkedInResults } from './linkedin-results';

type LinkedInReviewRow = NonNullable<FunctionReturnType<typeof api.linkedinReviews.getById>>;

interface BrandBoostResultProps {
  review: LinkedInReviewRow;
  onReset: () => void;
  isHistoryView?: boolean;
}

/** A saved Brand Boost review, the same right after the run and later from the history. */
export function BrandBoostResult({ review, onReset, isHistoryView = false }: BrandBoostResultProps) {
  return (
    <LinkedInResults
      result={review.analysis as LinkedInReviewResponse}
      onReset={onReset}
      isHistoryView={isHistoryView}
      analysisId={isHistoryView ? undefined : review._id}
      freePreview={review.freePreview}
    />
  );
}

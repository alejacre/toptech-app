'use client';

import { useState } from 'react';
import { useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { api } from '../../../../../../convex/_generated/api';
import { LinkRunPrompt } from '@/components/job-search/link-run-prompt';
import type { CVRoastResponse } from '@/lib/types';
import { RoastResults } from './roast-results';

type CvRoastRow = NonNullable<FunctionReturnType<typeof api.cvRoasts.getById>>;

interface CvRoastResultProps {
  roast: CvRoastRow;
  onReset: () => void;
  isHistoryView?: boolean;
}

/** A saved roast, the same right after the run and later from the history. */
export function CvRoastResult({ roast, onReset, isHistoryView = false }: CvRoastResultProps) {
  // "Mi CV" created from this roast, if any: the summary CTA opens it instead of creating another.
  const resumeDocument = useQuery(api.resumeDocuments.getForRoast, { roastId: roast._id });
  // Decided once, when the roast loads, so the prompt stays to confirm the link it just made.
  const [offerLink] = useState(() => !roast.jobApplicationId);

  return (
    <RoastResults
      result={roast.analysis as CVRoastResponse}
      onReset={onReset}
      isHistoryView={isHistoryView}
      targetRole={roast.targetRole}
      roastId={roast._id}
      resumeDocumentId={resumeDocument?.id ?? null}
      linkOffer={offerLink && <LinkRunPrompt feature="cvRoast" resultId={roast._id} quiet className="mt-0" />}
      freePreview={roast.freePreview}
    />
  );
}

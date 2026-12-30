'use client';

import { use } from 'react';
import { useQuery } from 'convex/react';
import { useRouter } from '@/i18n/navigation';
import { api } from '../../../../../../convex/_generated/api';
import type { Id } from '../../../../../../convex/_generated/dataModel';
import { SavedResultPage, useSavedResultArgs } from '@/components/tools/saved-result-page';
import { BrandBoostResult } from '../_components/brand-boost-result';

type PageProps = {
  params: Promise<{ id: string }>;
};

export default function LinkedInDetailPage({ params }: PageProps) {
  const { id } = use(params);
  const { push } = useRouter();
  const review = useQuery(api.linkedinReviews.getById, useSavedResultArgs(id as Id<'linkedinReviews'>));

  return (
    <SavedResultPage record={review}>
      {(saved) => <BrandBoostResult review={saved} onReset={() => push('/job-search')} isHistoryView />}
    </SavedResultPage>
  );
}

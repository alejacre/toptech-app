'use client';

import { use } from 'react';
import { useQuery } from 'convex/react';
import { useRouter } from '@/i18n/navigation';
import { api } from '../../../../../../convex/_generated/api';
import type { Id } from '../../../../../../convex/_generated/dataModel';
import { SavedResultPage, useSavedResultArgs } from '@/components/tools/saved-result-page';
import { CvRoastResult } from '../_components/cv-roast-result';

type PageProps = {
  params: Promise<{ id: string }>;
};

export default function CVRoastDetailPage({ params }: PageProps) {
  const { id } = use(params);
  const { push } = useRouter();
  const roast = useQuery(api.cvRoasts.getById, useSavedResultArgs(id as Id<'cvRoasts'>));

  return (
    <SavedResultPage record={roast}>
      {(saved) => <CvRoastResult roast={saved} onReset={() => push('/job-search')} isHistoryView />}
    </SavedResultPage>
  );
}

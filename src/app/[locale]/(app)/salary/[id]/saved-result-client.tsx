'use client';

import { use } from 'react';
import { useQuery } from 'convex/react';
import { useRouter } from '@/i18n/navigation';
import { api } from '../../../../../../convex/_generated/api';
import type { Id } from '../../../../../../convex/_generated/dataModel';
import { SavedResultPage, useSavedResultArgs } from '@/components/tools/saved-result-page';
import { SalaryResult } from '../_components/salary-result';

type PageProps = {
  params: Promise<{ id: string }>;
};

export default function SalaryDetailPage({ params }: PageProps) {
  const { id } = use(params);
  const { push } = useRouter();
  const analysis = useQuery(api.salaryAnalyses.getById, useSavedResultArgs(id as Id<'salaryAnalyses'>));

  return (
    <SavedResultPage record={analysis}>
      {(saved) => <SalaryResult analysis={saved} onReset={() => push('/job-search')} isHistoryView />}
    </SavedResultPage>
  );
}

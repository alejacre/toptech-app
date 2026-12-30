'use client';

import { use } from 'react';
import { DetailPageLoading, DetailPageUnauthorized } from '@/components/shared/detail-page-states';
import { useCurrentUser } from '@/hooks/use-current-user';
import { SessionReport } from './session-report';

type Props = {
  params: Promise<{ sessionId: string }>;
};

/** Report of a finished full interview, rebuilt from its persisted answers. */
export default function MockInterviewSessionClient({ params }: Props) {
  const { sessionId } = use(params);
  const { isLoading, isAuthenticated } = useCurrentUser();

  if (isLoading) return <DetailPageLoading />;
  if (!isAuthenticated) return <DetailPageUnauthorized isAuthenticated={false} />;

  return (
    <div className="container mx-auto px-4 py-4 md:py-8 max-w-3xl">
      <SessionReport sessionId={sessionId} />
    </div>
  );
}

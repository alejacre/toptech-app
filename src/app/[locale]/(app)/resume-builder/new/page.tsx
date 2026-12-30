'use client';

import dynamic from 'next/dynamic';
import { DetailPageLoading } from '@/components/shared/detail-page-states';

// The draft lives in this browser's storage, so the page renders only on the client.
const GuestInterview = dynamic(() => import('../_components/interview/guest-interview').then((m) => m.GuestInterview), {
  ssr: false,
  loading: () => <DetailPageLoading />,
});

export default function NewResumePage() {
  return <GuestInterview />;
}

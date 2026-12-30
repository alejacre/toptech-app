import { Suspense } from 'react';
import type { Metadata } from 'next';
import MockInterviewLoading from './loading';
import { buildPageMetadata } from '@/lib/seo/localized-metadata';
import MockInterviewPageClient from './_components/mock-interview-page-client';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return buildPageMetadata(locale, 'mockInterview', '/mock-interview');
}

export default function MockInterviewPage() {
  return (
    <Suspense fallback={<MockInterviewLoading />}>
      <MockInterviewPageClient />
    </Suspense>
  );
}

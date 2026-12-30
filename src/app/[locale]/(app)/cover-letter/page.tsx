import { Suspense } from 'react';
import type { Metadata } from 'next';
import CoverLetterLoading from './loading';
import { buildPageMetadata } from '@/lib/seo/localized-metadata';
import CoverLetterPageClient from './cover-letter-page-client';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return buildPageMetadata(locale, 'coverLetter', '/cover-letter');
}

export default function CoverLetterPage() {
  return (
    <Suspense fallback={<CoverLetterLoading />}>
      <CoverLetterPageClient />
    </Suspense>
  );
}

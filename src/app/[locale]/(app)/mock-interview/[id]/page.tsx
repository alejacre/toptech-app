import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo/localized-metadata';
import MockInterviewDetailClient from '../_components/mock-interview-detail-client';

type PageProps = {
  params: Promise<{ locale: string; id: string }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale, id } = await params;
  return buildPageMetadata(locale, 'mockInterviewResult', `/mock-interview/${id}`, { noIndex: true });
}

export default function MockInterviewDetailPage({ params }: PageProps) {
  return <MockInterviewDetailClient params={params} />;
}

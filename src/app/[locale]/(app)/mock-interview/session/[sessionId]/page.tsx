import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo/localized-metadata';
import MockInterviewSessionClient from '../../_components/mock-interview-session-client';

type PageProps = {
  params: Promise<{ locale: string; sessionId: string }>;
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { locale, sessionId } = await params;
  return buildPageMetadata(locale, 'mockInterviewResult', `/mock-interview/session/${sessionId}`, { noIndex: true });
}

export default function MockInterviewSessionPage({ params }: PageProps) {
  return <MockInterviewSessionClient params={params} />;
}

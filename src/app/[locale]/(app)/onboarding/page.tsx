import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo/localized-metadata';
import OnboardingPageClient from './_components/onboarding-page-client';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return buildPageMetadata(locale, 'onboarding', '/onboarding', { noIndex: true });
}

export default function OnboardingPage() {
  return <OnboardingPageClient />;
}

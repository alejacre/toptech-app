import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo/localized-metadata';

/** The metadata of the tool's page and of a saved review's page (`[id]`). */
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return buildPageMetadata(locale, 'brandBoost', '/brand-boost');
}

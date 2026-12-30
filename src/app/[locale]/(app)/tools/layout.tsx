import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo/localized-metadata';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  // Signed-in navigation page: titled for the tab, excluded from indexing.
  return buildPageMetadata(locale, 'tools', '/tools', { noIndex: true });
}

export default function ToolsLayout({ children }: { children: React.ReactNode }) {
  return children;
}

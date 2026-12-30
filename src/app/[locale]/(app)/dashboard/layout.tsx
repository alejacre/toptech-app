import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo/localized-metadata';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  // Authenticated-only surface: titled for the tab, excluded from indexing.
  return buildPageMetadata(locale, 'dashboard', '/dashboard', { noIndex: true });
}

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return children;
}

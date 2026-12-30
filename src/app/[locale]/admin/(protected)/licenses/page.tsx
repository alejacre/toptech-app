import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo/localized-metadata';
import { AdminLicensesManager } from '@/components/admin/licenses-manager';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  // Admin-only surface: titled for the tab, excluded from indexing.
  return buildPageMetadata(locale, 'adminLicenses', '/admin/licenses', { noIndex: true });
}

export default function AdminLicensesPage() {
  return <AdminLicensesManager />;
}

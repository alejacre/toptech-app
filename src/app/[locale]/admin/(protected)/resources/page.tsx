import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo/localized-metadata';
import { AdminResourcesManager } from '@/components/admin/resources-manager';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  // Admin-only surface: titled for the tab, excluded from indexing.
  return buildPageMetadata(locale, 'adminResources', '/admin/resources', { noIndex: true });
}

export default function AdminResourcesPage() {
  return <AdminResourcesManager />;
}

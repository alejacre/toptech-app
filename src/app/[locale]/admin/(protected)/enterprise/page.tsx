import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo/localized-metadata';
import { AdminEnterpriseLeadsManager } from '@/components/admin/enterprise-leads-manager';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  // Admin-only surface: titled for the tab, excluded from indexing.
  return buildPageMetadata(locale, 'adminEnterprise', '/admin/enterprise', { noIndex: true });
}

export default function AdminEnterprisePage() {
  return <AdminEnterpriseLeadsManager />;
}

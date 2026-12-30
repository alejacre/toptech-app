import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo/localized-metadata';
import { AdminDiagnosticLeadsManager } from '@/components/admin/diagnostic-leads-manager';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  // Admin-only surface: titled for the tab, excluded from indexing.
  return buildPageMetadata(locale, 'adminLeads', '/admin/leads', { noIndex: true });
}

export default function AdminLeadsPage() {
  return <AdminDiagnosticLeadsManager />;
}

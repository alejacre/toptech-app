import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo/localized-metadata';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return buildPageMetadata(locale, 'adminNewsletter', '/admin/newsletter', { noIndex: true });
}

export default function AdminNewsletterLayout({ children }: { children: React.ReactNode }) {
  return children;
}

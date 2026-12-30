import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo/localized-metadata';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return buildPageMetadata(locale, 'login', '/auth/login', { noIndex: true });
}

export default function LoginLayout({ children }: { children: React.ReactNode }) {
  return children;
}

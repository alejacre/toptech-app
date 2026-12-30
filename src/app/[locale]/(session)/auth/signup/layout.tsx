import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo/localized-metadata';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return buildPageMetadata(locale, 'signup', '/auth/signup', { noIndex: true });
}

export default function SignupLayout({ children }: { children: React.ReactNode }) {
  return children;
}

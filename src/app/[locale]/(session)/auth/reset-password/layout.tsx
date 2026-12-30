import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo/localized-metadata';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return buildPageMetadata(locale, 'resetPassword', '/auth/reset-password', { noIndex: true });
}

export default function ResetPasswordLayout({ children }: { children: React.ReactNode }) {
  return children;
}

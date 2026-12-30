import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo/localized-metadata';
import { ProfileShell } from './_components/profile-shell';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return buildPageMetadata(locale, 'profile', '/profile', { noIndex: true });
}

export default function ProfileLayout({ children }: { children: React.ReactNode }) {
  return <ProfileShell>{children}</ProfileShell>;
}

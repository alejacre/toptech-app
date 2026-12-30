import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { resolveLocale } from '@/lib/seo/localized-metadata';

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: resolveLocale(locale), namespace: 'metadata.notFound' });
  return { title: t('title'), description: t('description'), robots: { index: false, follow: false } };
}

/**
 * Unknown paths inside a locale would otherwise fall through to the root
 * not-found, which renders outside the localized `<html>` layout. Throwing
 * here renders `[locale]/not-found.tsx` with the brand shell and `<html lang>`.
 */
export default function UnknownLocalizedRoute(): never {
  notFound();
}

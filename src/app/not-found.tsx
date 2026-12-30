import type { Metadata } from 'next';
import { NextIntlClientProvider } from 'next-intl';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { routing } from '@/i18n/routing';
import { buttonVariants } from '@/components/ui/button';
import { BrandMark } from '@/components/shared/brand-mark';
import { PageHeader } from '@/components/shared/page-header';
import { fontVariables } from '@/lib/fonts';

/**
 * Last-resort 404 for URLs the locale proxy never sees (for example paths with
 * a file extension). The root layout renders no document, so this page owns
 * `<html>`/`<body>` and speaks the default locale. Localized unknown routes are
 * caught by `[locale]/[...rest]` and render `[locale]/not-found.tsx` instead.
 */
const locale = routing.defaultLocale;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations({ locale, namespace: 'metadata.notFound' });
  return { title: t('title'), description: t('description'), robots: { index: false, follow: false } };
}

export default async function RootNotFound(): Promise<React.ReactElement> {
  const t = await getTranslations({ locale, namespace: 'pages.notFound' });

  return (
    <html lang={locale} className={fontVariables}>
      <body className="font-sans antialiased min-h-screen bg-background text-foreground">
        <main className="min-h-screen flex flex-col items-center justify-center gap-8 px-4 py-12 text-center">
          <BrandMark className="size-12" sizes="48px" />
          <PageHeader title={t('title')} subtitle={t('subtitle')} />
          {/* The locale layout is not mounted here, so Link gets its locale from this provider. */}
          <NextIntlClientProvider locale={locale} messages={null}>
            <Link href="/" className={buttonVariants({ size: 'lg', className: 'min-h-11' })}>
              {t('backHome')}
            </Link>
          </NextIntlClientProvider>
        </main>
      </body>
    </html>
  );
}

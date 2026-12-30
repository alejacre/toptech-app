import { Suspense } from 'react';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ConsentView } from '@/components/oauth/consent-view';
import { buildPrivateMetadata, resolveLocale } from '@/lib/seo/localized-metadata';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: resolveLocale(locale), namespace: 'pages.oauthConsent' });
  return buildPrivateMetadata(t('title'));
}

// OAuth consent screen. The machine authorization endpoint (/api/oauth/authorize)
// redirects the browser here with ?req=<id>.
export default function OAuthAuthorizePage() {
  return (
    <Suspense>
      <ConsentView />
    </Suspense>
  );
}

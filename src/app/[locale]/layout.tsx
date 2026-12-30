import type { Metadata } from 'next';
import {
  languageAlternates,
  localizedUrl,
  OG_IMAGE,
  OG_LOCALE,
  resolveLocale,
  SITE_NAME,
  SITE_URL,
} from '@/lib/seo/localized-metadata';
import { notFound } from 'next/navigation';
import { NextIntlClientProvider } from 'next-intl';
import { publicClientMessages } from '@/i18n/client-messages';
import { getMessages, getTranslations, setRequestLocale } from 'next-intl/server';
import { ThemeProvider } from '@/lib/theme-provider';
import { MobileMenuProvider } from '@/lib/mobile-menu-context';
import { MotionProvider } from '@/components/shared/motion-provider';
import { OrganizationJsonLd, WebSiteJsonLd } from '@/components/seo/json-ld';
import { ServiceWorkerRegistration } from '@/components/shared/sw-registration';
import { isAppClosed } from '@/lib/app-closed/flag';
import { sessionHintScript } from '@/lib/auth/session-hint';
import { VercelObservability } from '@/components/shared/vercel-observability';
import { routing, type Locale } from '@/i18n/routing';
import { fontVariables } from '@/lib/fonts';

type Props = {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
};

const HOME_KEYWORDS: Record<Locale, string[]> = {
  es: [
    'carrera tech',
    'CV tech',
    'salarios programador España',
    'búsqueda de empleo tech',
    'marca personal tech',
    'LinkedIn tech',
    'trabajo tecnología España',
  ],
  en: [
    'tech career',
    'tech CV',
    'developer salaries',
    'tech job search',
    'personal branding tech',
    'LinkedIn tech',
    'tech jobs',
  ],
  fr: [
    'carrière tech',
    'CV tech',
    'salaires développeur',
    "recherche d'emploi tech",
    'marque personnelle tech',
    'LinkedIn tech',
    'emplois tech',
  ],
  it: [
    'carriera tech',
    'CV tech',
    'stipendi sviluppatore',
    'ricerca lavoro tech',
    'personal branding tech',
    'LinkedIn tech',
    'lavoro tech',
  ],
};

// This build's own deployment (prod, dev or preview), not a hard-coded prod host.
const CONVEX_ORIGIN = process.env.NEXT_PUBLIC_CONVEX_URL ? new URL(process.env.NEXT_PUBLIC_CONVEX_URL).origin : null;
// Convex Auth namespaces its browser storage by the deployment URL.
const SESSION_HINT_SCRIPT = process.env.NEXT_PUBLIC_CONVEX_URL
  ? sessionHintScript(process.env.NEXT_PUBLIC_CONVEX_URL)
  : null;

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { locale: rawLocale } = await params;
  const locale = resolveLocale(rawLocale);
  const t = await getTranslations({ locale, namespace: isAppClosed() ? 'metadata.closed' : 'metadata.home' });
  const title = t('title');
  const description = t('description');
  const url = localizedUrl(locale, '/');

  return {
    metadataBase: new URL(SITE_URL),
    title: { default: title, template: `%s | ${SITE_NAME}` },
    description,
    keywords: HOME_KEYWORDS[locale],
    authors: [{ name: 'Alejandro Diez & Laura Pérez', url: SITE_URL }],
    creator: SITE_NAME,
    manifest: '/manifest.json',
    appleWebApp: {
      capable: true,
      // `black-translucent` paints white status-bar text over our light header, so the
      // clock disappears in light mode; `default` keeps it readable in both themes.
      statusBarStyle: 'default',
      title: SITE_NAME,
    },
    icons: {
      icon: [
        { url: '/favicon.ico', sizes: '32x32' },
        { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
        { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      ],
      apple: '/icons/apple-touch-icon.png',
    },
    alternates: { canonical: url, languages: languageAlternates('/') },
    openGraph: {
      type: 'website',
      locale: OG_LOCALE[locale],
      url,
      siteName: SITE_NAME,
      title,
      description,
      images: [{ ...OG_IMAGE, alt: title }],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [OG_IMAGE.url],
    },
    robots: {
      index: true,
      follow: true,
      googleBot: {
        index: true,
        follow: true,
        'max-video-preview': -1,
        'max-image-preview': 'large',
        'max-snippet': -1,
      },
    },
  };
}

export default async function LocaleLayout({ children, params }: Props) {
  const { locale } = await params;

  // Validate locale
  if (!routing.locales.includes(locale as (typeof routing.locales)[number])) {
    notFound();
  }

  // Enable static rendering
  setRequestLocale(locale);

  // Get messages for the current locale
  const messages = await getMessages();

  // Site-wide structured data. Page-specific schemas (FAQ, video) live on the
  // landing page itself, next to the visible content they describe.
  const siteDescription =
    (messages as { metadata?: { home?: { description?: string } } }).metadata?.home?.description ?? '';

  return (
    <html lang={locale} suppressHydrationWarning className={`${fontVariables} relative`}>
      <head>
        {/* Before the first paint: marks a browser with a session so static pages hide guest-only CTAs. */}
        {SESSION_HINT_SCRIPT && <script dangerouslySetInnerHTML={{ __html: SESSION_HINT_SCRIPT }} />}
        {CONVEX_ORIGIN && <link rel="preconnect" href={CONVEX_ORIGIN} />}
        <link rel="dns-prefetch" href="https://i.ytimg.com" />
        <link rel="dns-prefetch" href="https://www.youtube-nocookie.com" />
        <OrganizationJsonLd description={siteDescription} />
        <WebSiteJsonLd locale={locale} description={siteDescription} />
      </head>
      <body className="font-sans antialiased min-h-screen pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]">
        {/* No Convex Auth provider here: it reads the session cookie, which would make every page
            dynamic. Each route group mounts its own (ServerSessionProviders / ClientSessionProviders). */}
        <NextIntlClientProvider messages={publicClientMessages(messages)}>
          <ThemeProvider attribute="class" defaultTheme="system" enableSystem>
            <MobileMenuProvider>
              <MotionProvider>{children}</MotionProvider>
            </MobileMenuProvider>
          </ThemeProvider>
        </NextIntlClientProvider>
        <VercelObservability />
        <ServiceWorkerRegistration />
      </body>
    </html>
  );
}

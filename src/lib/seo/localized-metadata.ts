import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { DEFAULT_LOCALE, LOCALES, localizedPath, resolveLocale, type Locale } from '@/i18n/locales';

/** Canonical origin. Apex `toptech.es` 307s here, so every URL we emit uses www. */
export const SITE_URL = 'https://www.toptech.es';

export const OG_LOCALE: Record<Locale, string> = { es: 'es_ES', en: 'en_US', fr: 'fr_FR', it: 'it_IT' };

export const SITE_NAME = 'TŌPTĒCH';

/** Default social card, 1200x630 (see public/images/og-default.png). */
export const OG_IMAGE = { url: '/images/og-default.png', width: 1200, height: 630 } as const;

/** Re-exported for the pages and the frozen root layout that import it from here. */
export { resolveLocale };

export function localizedUrl(locale: Locale, path: string): string {
  return `${SITE_URL}${localizedPath(locale, path)}`;
}

/** hreflang map for every locale plus x-default pointing at the default locale. */
export function languageAlternates(path: string): Record<string, string> {
  return {
    ...Object.fromEntries(LOCALES.map((locale) => [locale, localizedUrl(locale, path)])),
    'x-default': localizedUrl(DEFAULT_LOCALE, path),
  };
}

/**
 * Locale-aware page metadata from the `metadata.<page>` namespace in
 * messages/*.json: title, description, canonical, hreflang alternates, Open
 * Graph and Twitter cards. Pass `noIndex` for authenticated-only surfaces.
 */
export async function buildPageMetadata(
  rawLocale: string,
  page: string,
  path: string,
  options: { noIndex?: boolean } = {},
): Promise<Metadata> {
  const locale = resolveLocale(rawLocale);
  const t = await getTranslations({ locale, namespace: `metadata.${page}` });
  return buildLocalizedMetadata(locale, { title: t('title'), description: t('description') }, path, options);
}

/**
 * Same metadata shape as `buildPageMetadata` for copy that does not live in
 * messages/*.json (e.g. a Convex record already resolved for the locale).
 */
export function buildLocalizedMetadata(
  rawLocale: string,
  copy: { title: string; description: string },
  path: string,
  options: { noIndex?: boolean } = {},
): Metadata {
  const locale = resolveLocale(rawLocale);
  const { title, description } = copy;
  const url = localizedUrl(locale, path);

  return {
    title,
    description,
    alternates: { canonical: url, languages: languageAlternates(path) },
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      title: `${title} | ${SITE_NAME}`,
      description,
      url,
      locale: OG_LOCALE[locale],
      images: [{ ...OG_IMAGE, alt: title }],
    },
    twitter: { card: 'summary_large_image', title: `${title} | ${SITE_NAME}`, description, images: [OG_IMAGE.url] },
    ...(options.noIndex ? { robots: { index: false, follow: false } } : {}),
  };
}

/**
 * Metadata for private surfaces with no stable public URL (a query-bound OAuth
 * consent, tenant workspaces): noindex, and an empty `alternates` so the root
 * layout's home canonical and hreflang do not apply to them.
 */
export function buildPrivateMetadata(title: string): Metadata {
  return { title, robots: { index: false, follow: false }, alternates: {} };
}

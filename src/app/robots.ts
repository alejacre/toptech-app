import type { MetadataRoute } from 'next';
import { routing } from '@/i18n/routing';
import { SITE_URL } from '@/lib/seo/localized-metadata';

/** Authenticated or transactional surfaces that must not be indexed. */
const PRIVATE_PATHS = [
  '/roadmap',
  '/job-search',
  '/dashboard',
  '/applications',
  '/tools',
  '/profile',
  '/admin',
  '/onboarding',
  '/auth',
  '/unsubscribe',
  '/newsletter',
  '/organizations',
];

export default function robots(): MetadataRoute.Robots {
  // localePrefix is `as-needed`, so each path exists both bare (es) and prefixed (en/fr/it).
  const prefixes = ['', ...routing.locales.filter((l) => l !== routing.defaultLocale).map((l) => `/${l}`)];
  const disallow = ['/api/', ...prefixes.flatMap((prefix) => PRIVATE_PATHS.map((path) => `${prefix}${path}`))];

  return {
    rules: [{ userAgent: '*', allow: '/', disallow }],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}

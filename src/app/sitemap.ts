import type { MetadataRoute } from 'next';
import { routing } from '@/i18n/routing';
import { languageAlternates, localizedUrl } from '@/lib/seo/localized-metadata';
import { isAppClosed } from '@/lib/app-closed/flag';
import { isOpenWhileClosed } from '@/lib/app-closed/routes';
import { getTool, type ToolId } from '@/lib/tool-catalogue';

const toolPath = (id: ToolId): string => getTool(id).href;

type ChangeFrequency = NonNullable<MetadataRoute.Sitemap[number]['changeFrequency']>;

/**
 * Public, indexable routes. `lastModified` is a fixed per-route date (bump it
 * when the page copy changes); emitting `new Date()` tells crawlers every page
 * changed on every crawl, which they learn to ignore.
 */
const STATIC_ROUTES: { path: string; priority: number; changeFreq: ChangeFrequency; lastModified: string }[] = [
  { path: '/', priority: 1.0, changeFreq: 'weekly', lastModified: '2026-09-01' },
  { path: toolPath('cvRoast'), priority: 0.9, changeFreq: 'monthly', lastModified: '2026-08-15' },
  { path: toolPath('salary'), priority: 0.9, changeFreq: 'monthly', lastModified: '2026-08-15' },
  { path: toolPath('brandBoost'), priority: 0.9, changeFreq: 'monthly', lastModified: '2026-08-15' },
  { path: toolPath('mockInterview'), priority: 0.9, changeFreq: 'monthly', lastModified: '2026-08-15' },
  { path: toolPath('coverLetter'), priority: 0.8, changeFreq: 'monthly', lastModified: '2026-08-15' },
  { path: toolPath('resumeBuilder'), priority: 0.8, changeFreq: 'monthly', lastModified: '2026-09-01' },
  { path: '/pricing', priority: 0.8, changeFreq: 'monthly', lastModified: '2026-08-15' },
  { path: '/enterprise', priority: 0.7, changeFreq: 'monthly', lastModified: '2026-08-15' },
  { path: toolPath('resources'), priority: 0.7, changeFreq: 'weekly', lastModified: '2026-09-01' },
  { path: '/contact', priority: 0.6, changeFreq: 'monthly', lastModified: '2026-06-01' },
  { path: '/terms', priority: 0.3, changeFreq: 'yearly', lastModified: '2026-06-01' },
  { path: '/privacy', priority: 0.3, changeFreq: 'yearly', lastModified: '2026-06-01' },
  { path: '/cookies', priority: 0.3, changeFreq: 'yearly', lastModified: '2026-06-01' },
];

export default function sitemap(): MetadataRoute.Sitemap {
  const routes = STATIC_ROUTES.filter(({ path }) => !isAppClosed() || isOpenWhileClosed(path));
  return routes.flatMap((route) =>
    routing.locales.map((locale) => ({
      // Same URL shape as the canonical: no prefix for the default locale, www host.
      url: localizedUrl(locale, route.path),
      lastModified: new Date(route.lastModified),
      changeFrequency: route.changeFreq,
      priority: route.priority,
      alternates: { languages: languageAlternates(route.path) },
    })),
  );
}

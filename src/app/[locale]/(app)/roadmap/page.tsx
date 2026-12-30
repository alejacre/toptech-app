import { redirect } from '@/i18n/navigation';
import { resolveLocale } from '@/i18n/locales';

/** The Roadmap landing became "Tu búsqueda"; old links and bookmarks keep working. */
export default async function RoadmapRedirect({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  redirect({ href: '/job-search', locale: resolveLocale(locale) });
}

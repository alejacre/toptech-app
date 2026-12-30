import type { Metadata } from 'next';
import { fetchQuery } from 'convex/nextjs';
import { api } from '../../../../../../convex/_generated/api';
import { localizeResource } from '@/lib/content/resource-translations';
import { SITE_NAME, buildLocalizedMetadata, buildPageMetadata } from '@/lib/seo/localized-metadata';

type LayoutProps = {
  params: Promise<{ locale: string; id: string }>;
};

/**
 * Per-resource title and description in the visitor's locale, with the
 * resource URL as canonical. Unknown slugs are not indexed; if Convex is
 * unreachable the generic resources copy is used so the page still renders.
 */
export async function generateMetadata({ params }: LayoutProps): Promise<Metadata> {
  const { locale, id } = await params;
  const path = `/resources/${id}`;

  let resource;
  try {
    resource = await fetchQuery(api.resourceFiles.getBySlug, { slug: id });
  } catch {
    return buildPageMetadata(locale, 'resources', path);
  }

  if (!resource) return buildPageMetadata(locale, 'resources', path, { noIndex: true });

  const { title, description } = localizeResource(resource, locale);
  const metadata = buildLocalizedMetadata(locale, { title, description }, path, { noIndex: resource.hidden === true });
  // The [locale] title template does not reach this nested segment, so the
  // brand suffix the other pages get is added here.
  return { ...metadata, title: { absolute: `${title} | ${SITE_NAME}` } };
}

export default function ResourceDetailLayout({ children }: { children: React.ReactNode }) {
  return children;
}

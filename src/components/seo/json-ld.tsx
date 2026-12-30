import { getIntlLocale } from '@/lib/utils/locale';
import { localizedUrl, resolveLocale, SITE_NAME, SITE_URL } from '@/lib/seo/localized-metadata';

const SAME_AS = ['https://www.linkedin.com/company/toptech-es', 'https://www.instagram.com/toptech.es/'];

// JSON.stringify does not HTML-escape, so a `</script>` (or `<`) in the data
// would break out of the script tag and become XSS. Escape `<`, `>`, and `&`
// before embedding so the markup stays inert even if the schema data changes.
function serializeJsonLd(schema: object): string {
  return JSON.stringify(schema).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

function JsonLd({ schema }: { schema: object }) {
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(schema) }} />;
}

interface SiteJsonLdProps {
  locale: string;
  /** Localized site description (metadata.home.description). */
  description: string;
}

export function OrganizationJsonLd({ description }: Pick<SiteJsonLdProps, 'description'>) {
  return (
    <JsonLd
      schema={{
        '@context': 'https://schema.org',
        '@type': 'Organization',
        name: SITE_NAME,
        url: SITE_URL,
        logo: `${SITE_URL}/images/toptechlogo.webp`,
        description,
        founder: { '@type': 'Person', name: 'Laura Pérez', jobTitle: 'Ex-Amazon Recruiter' },
        sameAs: SAME_AS,
      }}
    />
  );
}

export function WebSiteJsonLd({ locale, description }: SiteJsonLdProps) {
  const resolved = resolveLocale(locale);
  return (
    <JsonLd
      schema={{
        '@context': 'https://schema.org',
        '@type': 'WebSite',
        name: SITE_NAME,
        url: localizedUrl(resolved, '/'),
        description,
        inLanguage: getIntlLocale(resolved),
      }}
    />
  );
}

interface FaqItem {
  question: string;
  answer: string;
}

/**
 * FAQPage rich result. Render it only on the page that shows the FAQ: Google
 * requires the marked-up questions to be visible to the user on that URL.
 */
export function FaqJsonLd({ items }: { items: FaqItem[] }) {
  if (!items?.length) return null;

  return (
    <JsonLd
      schema={{
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: items.map((item) => ({
          '@type': 'Question',
          name: item.question,
          acceptedAnswer: { '@type': 'Answer', text: item.answer },
        })),
      }}
    />
  );
}

interface VideoJsonLdProps {
  videoId: string;
  name: string;
  description: string;
  uploadDate: string;
}

/** VideoObject rich result for the hero VSL; render it where the video is embedded. */
export function VideoJsonLd({ videoId, name, description, uploadDate }: VideoJsonLdProps) {
  return (
    <JsonLd
      schema={{
        '@context': 'https://schema.org',
        '@type': 'VideoObject',
        name,
        description,
        thumbnailUrl: [`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`],
        uploadDate,
        contentUrl: `https://www.youtube.com/watch?v=${videoId}`,
        embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}`,
      }}
    />
  );
}

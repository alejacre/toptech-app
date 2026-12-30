import type { Metadata } from 'next';
import { buildPageMetadata } from '@/lib/seo/localized-metadata';
import { NewsletterPreviewCopyProvider } from '@/components/admin/newsletter/newsletter-preview-copy';
import esMessages from '@/../messages/es.json';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return buildPageMetadata(locale, 'adminNewsletterEditor', '/admin/newsletter/editor', { noIndex: true });
}

export default function AdminNewsletterEditorLayout({ children }: { children: React.ReactNode }) {
  // The email itself is Spanish-only; the preview body must match what is sent.
  return (
    <NewsletterPreviewCopyProvider messages={esMessages.admin.newsletter.preview}>
      {children}
    </NewsletterPreviewCopyProvider>
  );
}

import { AreaMessages } from '@/components/i18n/area-messages';
import { ServerSessionProviders } from '@/components/session/server-session-providers';
import type { Metadata, Viewport } from 'next';
import { AdminLayout } from '@/components/admin/admin-layout';
import { buildPageMetadata } from '@/lib/seo/localized-metadata';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  return buildPageMetadata(locale, 'admin', '/admin', { noIndex: true });
}

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Pinch-zoom intentionally left enabled (WCAG 1.4.4 / 1.4.10).
};

/** The admin panel lists users and their data: masked in session replays. */
export default function AdminRootLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="contents ph-mask" data-clarity-mask="true">
      <ServerSessionProviders>
        <AreaMessages>
          <AdminLayout>{children}</AdminLayout>
        </AreaMessages>
      </ServerSessionProviders>
    </div>
  );
}

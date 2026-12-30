import { AreaMessages } from '@/components/i18n/area-messages';
import { ServerSessionProviders } from '@/components/session/server-session-providers';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { B2BShell } from '@/components/b2b/b2b-shell';
import { B2BWorkspaceProvider } from '@/components/b2b/b2b-provider';
import { buildPrivateMetadata, resolveLocale } from '@/lib/seo/localized-metadata';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale: resolveLocale(locale), namespace: 'b2b.common' });
  return buildPrivateMetadata(t('workspace'));
}

export default function B2BLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="contents ph-no-capture ph-mask" data-clarity-mask="true">
      <ServerSessionProviders>
        <AreaMessages>
          <B2BWorkspaceProvider>
            <B2BShell>{children}</B2BShell>
          </B2BWorkspaceProvider>
        </AreaMessages>
      </ServerSessionProviders>
    </div>
  );
}

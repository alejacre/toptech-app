'use client';

import { m } from 'framer-motion';
import { staggerItemWithDelay } from '@/lib/constants/animations';
import { Link } from '@/i18n/navigation';
import { useTranslations } from 'next-intl';
import PageLayout from '@/components/general/page-layout';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import { ClientSessionProviders } from '@/components/session/client-session-providers';

export default function NotFound() {
  const t = useTranslations('pages.notFound');
  // Rendered outside every route group, so it mounts the static pages' Convex providers.
  return (
    <ClientSessionProviders>
      <PageLayout hideNewsletter>
        <section className="py-12 md:py-20">
          <div className="container mx-auto px-4 max-w-2xl text-center">
            {/* Plain cause, then the two ways out */}
            <m.div {...staggerItemWithDelay(0.2)} className="mb-8">
              <PageHeader title={t('title')} subtitle={t('subtitle')} />
            </m.div>

            {/* CTA Buttons */}
            <m.div {...staggerItemWithDelay(0.3)} className="flex flex-col sm:flex-row gap-3 justify-center">
              <Button size="lg" className="min-h-11" asChild>
                <Link href="/">{t('backHome')}</Link>
              </Button>
              <Button variant="outline" size="lg" className="min-h-11" asChild>
                <Link href="/cv-roast">{t('analyzeCv')}</Link>
              </Button>
            </m.div>
          </div>
        </section>
      </PageLayout>
    </ClientSessionProviders>
  );
}

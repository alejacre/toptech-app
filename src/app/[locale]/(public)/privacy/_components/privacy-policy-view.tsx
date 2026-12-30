'use client';

import { m } from 'framer-motion';
import { useTranslations, useLocale } from 'next-intl';
import { staggerItem, staggerItemWithDelay } from '@/lib/constants/animations';
import PageLayout from '@/components/general/page-layout';
import { PageHeader } from '@/components/shared/page-header';
import { getIntlLocale } from '@/lib/utils/locale';
import { PRIVACY_POLICY_EFFECTIVE_AT, type DataControllerParams } from '@/lib/constants/legal';

interface PrivacyPolicyViewProps {
  /** Controller identity params; see `getDataControllerParams`. */
  controller: DataControllerParams;
}

export function PrivacyPolicyView({ controller }: PrivacyPolicyViewProps) {
  const t = useTranslations('pages.privacy');
  const locale = useLocale();
  const sections = t.raw('sections') as Array<{ id: string; title: string; items: string[] }>;
  const contactEmail = controller.contactEmail;

  const formattedDate = new Date(PRIVACY_POLICY_EFFECTIVE_AT).toLocaleDateString(getIntlLocale(locale), {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    // The effective dates are UTC midnights; without a fixed zone the server
    // (UTC) and a browser west of UTC print different days.
    timeZone: 'UTC',
  });

  return (
    <PageLayout hideNewsletter>
      <section className="py-12 md:py-20">
        <div className="container mx-auto px-4 max-w-3xl">
          <m.div {...staggerItem} className="mb-10">
            <PageHeader title={t('title')} subtitle={`${t('lastUpdated')} ${formattedDate}`} className="text-left" />
          </m.div>

          <m.div {...staggerItemWithDelay(0.1)} className="space-y-10">
            <p className="text-muted-foreground leading-relaxed">{t('intro')}</p>

            {sections.map((section, i) => (
              <section key={section.id}>
                <h2 className="font-display text-lg font-bold">{section.title}</h2>
                <ul className="mt-3 list-disc space-y-2 pl-5 text-muted-foreground">
                  {section.items.map((item, j) => (
                    <li key={item}>{t(`sections.${i}.items.${j}`, controller)}</li>
                  ))}
                </ul>
              </section>
            ))}

            <section>
              <h2 className="font-display text-lg font-bold">{t('contact.title')}</h2>
              <p className="mt-2 text-muted-foreground">
                {t('contact.text')}{' '}
                {contactEmail.includes('@') ? (
                  <a
                    href={`mailto:${contactEmail}`}
                    className="-my-3 inline-block py-3 text-accent-link underline underline-offset-2"
                  >
                    {contactEmail}
                  </a>
                ) : (
                  contactEmail
                )}
              </p>
            </section>

            <p className="text-sm text-muted-foreground">{t('footer', controller)}</p>
          </m.div>
        </div>
      </section>
    </PageLayout>
  );
}

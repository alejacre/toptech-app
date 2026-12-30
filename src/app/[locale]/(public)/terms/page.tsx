'use client';

import { m } from 'framer-motion';
import { staggerItem, staggerItemWithDelay } from '@/lib/constants/animations';
import { useTranslations, useLocale } from 'next-intl';
import PageLayout from '@/components/general/page-layout';
import { PageHeader } from '@/components/shared/page-header';
import { getIntlLocale } from '@/lib/utils/locale';
import { DATA_CONTROLLER, TERMS_EFFECTIVE_AT, getDataControllerParams } from '@/lib/constants/legal';

type Section = {
  title: string;
  content: string;
};

type ProviderField = {
  label: string;
  value: string;
};

export default function TermsPage() {
  const t = useTranslations('pages.terms');
  const locale = useLocale();
  // Raw copy skips ICU, so the provider's details go into the withdrawal model form here
  // (an unset field shows a [PENDING] marker outside production, like the privacy policy).
  const controller = getDataControllerParams(process.env.NEXT_PUBLIC_VERCEL_ENV === 'production');
  const sections = (t.raw('sections') as Section[]).map((section) => ({
    ...section,
    content: section.content
      .replaceAll('{email}', controller.contactEmail)
      .replaceAll('{name}', controller.controllerName)
      .replaceAll('{taxId}', controller.controllerTaxId)
      .replaceAll('{address}', controller.controllerAddress),
  }));
  // LSSI art. 10 identity (holder, NIF, address) comes from the same source as the privacy policy.
  const providerFields: ProviderField[] = [
    { label: t('provider.labels.holder'), value: DATA_CONTROLLER.controllerName },
    { label: t('provider.labels.taxId'), value: DATA_CONTROLLER.controllerTaxId },
    { label: t('provider.labels.address'), value: DATA_CONTROLLER.controllerAddress },
    ...(t.raw('provider.fields') as ProviderField[]),
  ].filter((field) => field.value.trim());

  const formattedDate = new Date(TERMS_EFFECTIVE_AT).toLocaleDateString(getIntlLocale(locale), {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  return (
    <PageLayout hideNewsletter>
      <section className="py-12 md:py-20">
        <div className="container mx-auto px-4 max-w-3xl">
          <m.div {...staggerItem} className="mb-10">
            <PageHeader title={t('title')} subtitle={`${t('lastUpdated')} ${formattedDate}`} className="text-left" />
          </m.div>

          <m.div {...staggerItemWithDelay(0.1)} className="space-y-10">
            <p className="text-muted-foreground leading-relaxed">
              <span className="font-bold text-foreground">{t('summary.label')}</span> {t('summary.text')}
            </p>

            {sections.map((section) => (
              <section key={section.title}>
                <h2 className="font-display text-lg font-bold">{section.title}</h2>
                <p className="mt-2 text-muted-foreground leading-relaxed whitespace-pre-line">{section.content}</p>
              </section>
            ))}

            <section>
              <h2 className="font-display text-lg font-bold">{t('provider.title')}</h2>
              <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {providerFields.map((field) => (
                  <div key={field.label}>
                    <dt className="text-foreground">{field.label}</dt>
                    <dd className="text-muted-foreground">{field.value}</dd>
                  </div>
                ))}
              </dl>
            </section>

            <p className="text-muted-foreground">
              {t('footer')}{' '}
              <a
                href="mailto:admin@toptech.es"
                className="-my-3 inline-block py-3 text-accent-link underline underline-offset-2"
              >
                admin@toptech.es
              </a>
            </p>
          </m.div>
        </div>
      </section>
    </PageLayout>
  );
}

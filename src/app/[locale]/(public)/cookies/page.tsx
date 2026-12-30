'use client';

import { m } from 'framer-motion';
import { staggerItem, staggerItemWithDelay } from '@/lib/constants/animations';
import { useTranslations, useLocale } from 'next-intl';
import PageLayout from '@/components/general/page-layout';
import { ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import { getIntlLocale } from '@/lib/utils/locale';
import { openCookieSettings } from '@/lib/consent';
import { COOKIES_POLICY_EFFECTIVE_AT } from '@/lib/constants/legal';

const browserInstructions = [
  { name: 'Chrome', url: 'https://support.google.com/chrome/answer/95647' },
  { name: 'Firefox', url: 'https://support.mozilla.org/es/kb/cookies-informacion-que-los-sitios-web-guardan-en-' },
  { name: 'Safari', url: 'https://support.apple.com/es-es/guide/safari/sfri11471/mac' },
  {
    name: 'Edge',
    url: 'https://support.microsoft.com/es-es/microsoft-edge/eliminar-las-cookies-en-microsoft-edge-63947406-40ac-c3b8-57b9-2a946a29ae09',
  },
];

type CookieItem = {
  name: string;
  purpose: string;
  duration: string;
};

type CookieType = {
  title: string;
  description: string;
  cookies: CookieItem[];
};

export default function CookiesPage() {
  const t = useTranslations('pages.cookies');
  const locale = useLocale();
  const types = t.raw('types') as CookieType[];

  const formattedDate = new Date(COOKIES_POLICY_EFFECTIVE_AT).toLocaleDateString(getIntlLocale(locale), {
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
            <section>
              <h2 className="font-display text-lg font-bold">{t('intro.title')}</h2>
              <p className="mt-2 text-muted-foreground leading-relaxed">{t('intro.text')}</p>
            </section>

            <section>
              <h2 className="font-display text-lg font-bold">{t('configure.title')}</h2>
              <p className="mt-2 mb-4 text-muted-foreground">{t('configure.text')}</p>
              <Button className="min-h-11" onClick={openCookieSettings}>
                {t('configure.button')}
              </Button>
            </section>

            {types.map((type) => (
              <section key={type.title}>
                <h2 className="font-display text-lg font-bold">{type.title}</h2>
                <p className="mt-2 text-muted-foreground">{type.description}</p>
                <ul className="mt-3 divide-y divide-border">
                  {type.cookies.map((cookie) => (
                    <li key={cookie.name} className="py-3 text-sm">
                      <div className="flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
                        <span className="min-w-0 break-words font-mono text-xs text-foreground">{cookie.name}</span>
                        <span className="text-muted-foreground sm:w-2/5 sm:shrink-0 sm:text-right">
                          {cookie.duration}
                        </span>
                      </div>
                      <p className="mt-1 text-muted-foreground">{cookie.purpose}</p>
                    </li>
                  ))}
                </ul>
              </section>
            ))}

            <section>
              <h2 className="font-display text-lg font-bold">{t('browser.title')}</h2>
              <p className="mt-2 text-muted-foreground">{t('browser.text')}</p>
              <ul className="mt-2 flex flex-wrap gap-x-6">
                {browserInstructions.map((browser) => (
                  <li key={browser.name}>
                    <a
                      href={browser.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-11 items-center gap-1.5 text-accent-link underline underline-offset-2"
                    >
                      {browser.name}
                      <ExternalLink aria-hidden="true" className="size-3.5" />
                    </a>
                  </li>
                ))}
              </ul>
            </section>

            <p className="text-muted-foreground">
              {t('aepd.text')}{' '}
              <a
                href="https://www.aepd.es/guias/guia-cookies.pdf"
                target="_blank"
                rel="noopener noreferrer"
                className="-my-3 py-3 text-accent-link underline underline-offset-2 inline-flex items-center gap-1"
              >
                {t('aepd.link')}
                <ExternalLink aria-hidden="true" className="size-3.5" />
              </a>
            </p>
          </m.div>
        </div>
      </section>
    </PageLayout>
  );
}

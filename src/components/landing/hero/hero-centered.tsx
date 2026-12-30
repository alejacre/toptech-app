'use client';

import Image from 'next/image';
import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { BILLING_PRICES } from '@/lib/constants/billing';
import { TESTIMONIALS_META } from '@/lib/constants/testimonials';
import { formatEur } from '@/lib/utils/format-price';
import { Play } from 'lucide-react';
import { CvRoastExampleCard } from './cv-roast-example-card';
import { LANDING_VERSION, TRUST_TESTIMONIAL_INDICES } from '@/components/landing/shared/constants';
import { usePostHogCapture } from '@/hooks/use-posthog-capture';

/** Section id: e2e specs and in-page analytics target the hero by it. */
const HERO_ID = 'hero';

const TRUST_AVATARS = TRUST_TESTIMONIAL_INDICES.map((i) => TESTIMONIALS_META[i]).filter(
  (person): person is typeof person & { image: string } => Boolean(person.image),
);

/**
 * Static on purpose: the headline is the LCP candidate, so nothing here waits
 * on an entrance animation before it paints. The visual is the product (an
 * example CV Roast result); Laura's video lives in "how it works" (#video).
 */
export default function HeroCentered(): React.ReactNode {
  const t = useTranslations('landing.hero');
  const locale = useLocale();
  const { captureCta } = usePostHogCapture();

  return (
    <section id={HERO_ID} aria-labelledby="hero-title" className="pt-8 pb-14 md:pt-14 md:pb-20 lg:pt-16">
      <div className="container mx-auto px-4">
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:grid-rows-[auto_auto] lg:gap-x-14 lg:gap-y-10">
          {/* Copy + CTA */}
          <div className="lg:col-start-1 lg:row-start-1 lg:self-end">
            <h1
              id="hero-title"
              className="font-display font-extrabold text-[clamp(2.25rem,5.2vw,3.75rem)] leading-[1.05] tracking-tight text-foreground text-balance"
            >
              {t('headline')}
            </h1>

            <p className="mt-5 max-w-xl text-base text-muted-foreground md:text-lg">{t('subheadline')}</p>

            <div className="mt-8">
              <Button size="xl" className="w-full sm:w-auto" asChild>
                <Link
                  href={t('ctaHref')}
                  onClick={() => captureCta('hero', { cta_text: t('cta'), landing_version: LANDING_VERSION })}
                >
                  {t('cta')}
                </Link>
              </Button>
              <p className="mt-3 text-sm text-muted-foreground">{t('freeNote')}</p>
              <a
                href="#pricing"
                onClick={() => captureCta('hero_price_anchor', { landing_version: LANDING_VERSION })}
                className="mt-1 inline-flex min-h-11 items-center text-sm font-bold text-accent-link underline-offset-4 hover:underline"
              >
                {t('priceAnchor', { price: formatEur(BILLING_PRICES.proOneOffEur, locale) })}
              </a>
            </div>
          </div>

          {/* Product example + link to Laura's video, under the CTA on mobile */}
          <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:self-center">
            <CvRoastExampleCard />
            <a
              href="#video"
              onClick={() => captureCta('hero_video', { landing_version: LANDING_VERSION })}
              className="mt-4 inline-flex min-h-11 items-center gap-2.5 rounded-full border border-border py-1 pr-4 pl-1 text-sm text-foreground transition-colors hover:border-accent/60"
            >
              <span aria-hidden="true" className="grid size-8 shrink-0 place-items-center rounded-full bg-accent">
                <Play className="size-3.5 fill-current text-accent-foreground" />
              </span>
              {t('videoLink')}
            </a>
          </div>

          {/* Trust row */}
          <div className="flex items-center gap-3 lg:col-start-1 lg:row-start-2 lg:self-start">
            <div className="flex shrink-0 -space-x-2">
              {TRUST_AVATARS.map((person) => (
                <Image
                  key={person.name}
                  src={person.image}
                  alt=""
                  width={36}
                  height={36}
                  className="size-9 rounded-full object-cover ring-2 ring-background"
                />
              ))}
            </div>
            <p className="text-sm text-muted-foreground text-pretty">{t('trust')}</p>
          </div>
        </div>
      </div>
    </section>
  );
}

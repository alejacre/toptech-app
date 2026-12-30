'use client';

import { Link } from '@/i18n/navigation';
import { ArrowRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { RevealWrapper } from '../shared/reveal-wrapper';
import { LANDING_VERSION } from '../shared/constants';
import { SPACING } from '@/lib/constants/design-tokens';
import { usePostHogCapture } from '@/hooks/use-posthog-capture';

/**
 * The single closing CTA: same label and destination as the hero.
 * `showDiagnosticLink` comes from the server-side launch flag.
 */
export default function LandingCtaSection({
  showDiagnosticLink = false,
}: {
  showDiagnosticLink?: boolean;
}): React.ReactNode {
  const t = useTranslations('landing.cta');
  const tHero = useTranslations('landing.hero');
  const { captureCta } = usePostHogCapture();

  return (
    <section aria-labelledby="final-cta-title" className={SPACING.section.sm}>
      <div className="container mx-auto px-4">
        <div className="rounded-lg bg-accent px-6 py-12 text-center md:px-16 md:py-16">
          <RevealWrapper className="mx-auto max-w-2xl">
            <h2
              id="final-cta-title"
              className="font-display text-3xl font-bold tracking-tight text-accent-foreground text-balance md:text-4xl"
            >
              {t('title')}
            </h2>
            <p className="mt-3 text-lg text-accent-foreground">{t('subtitle')}</p>
            <Button
              variant="outline"
              size="xl"
              className="mt-8 w-full gap-2 bg-background text-foreground hover:bg-background/90 sm:w-auto"
              asChild
            >
              <Link
                href={tHero('ctaHref')}
                onClick={() => captureCta('cta_section', { cta_text: tHero('cta'), landing_version: LANDING_VERSION })}
              >
                {tHero('cta')}
                <ArrowRight aria-hidden="true" className="size-5" />
              </Link>
            </Button>
            {showDiagnosticLink && (
              <div>
                <Link
                  href="/diagnostico"
                  onClick={() => captureCta('cta_section_diagnostic', { landing_version: LANDING_VERSION })}
                  className="mt-4 inline-flex min-h-11 items-center text-sm font-bold text-accent-foreground underline underline-offset-4"
                >
                  {t('diagnosticLink')}
                </Link>
              </div>
            )}
          </RevealWrapper>
        </div>
      </div>
    </section>
  );
}

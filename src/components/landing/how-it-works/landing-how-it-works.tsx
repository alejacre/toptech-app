'use client';

import { useEffect, useRef } from 'react';
import { useInView } from 'framer-motion';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { SectionHeader } from '../shared/section-header';
import { LANDING_VERSION } from '../shared/constants';
import { VslPlayer } from '../vsl/vsl-player';
import { SPACING } from '@/lib/constants/design-tokens';
import { getTool, type ToolId } from '@/lib/tool-catalogue';
import { usePostHogCapture } from '@/hooks/use-posthog-capture';

/**
 * The six plan tools, grouped by the step of the job search they serve.
 * Every plan tool appears exactly once (Recursos is not a plan tool).
 */
export const STEP_TOOLS: readonly (readonly ToolId[])[] = [
  ['cvRoast'],
  ['resumeBuilder', 'brandBoost', 'coverLetter'],
  ['mockInterview', 'salary'],
];

interface Step {
  title: string;
  description: string;
  availability: string;
}

export default function LandingHowItWorks(): React.ReactNode {
  const t = useTranslations('landing.howItWorks');
  const tHero = useTranslations('landing.hero');
  const tVsl = useTranslations('landing.vsl');
  const steps = t.raw('steps') as Step[];

  const sectionRef = useRef<HTMLElement>(null);
  const sectionInView = useInView(sectionRef, { once: true, margin: '-100px' });
  const viewedRef = useRef(false);
  const { captureEvent, captureCta } = usePostHogCapture();

  useEffect(() => {
    if (sectionInView && !viewedRef.current) {
      viewedRef.current = true;
      captureEvent('section_view', { section: 'how_it_works', landing_version: LANDING_VERSION });
    }
  }, [sectionInView, captureEvent]);

  return (
    <section ref={sectionRef} id="how-it-works" aria-labelledby="how-title" className={SPACING.section.sm}>
      <div className="container mx-auto px-4">
        <SectionHeader id="how-title" title={t('title')} />

        <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)] lg:gap-14">
          <ol className="space-y-8">
            {steps.map((step, i) => (
              <li key={step.title}>
                <h3 className="font-display text-xl font-bold text-foreground">
                  {i + 1}. {step.title}
                </h3>
                <p className="mt-2 text-muted-foreground leading-relaxed">{step.description}</p>
                <ul aria-label={t('toolsLabel')} className="mt-4 flex flex-wrap gap-2">
                  {(STEP_TOOLS[i] ?? []).map((key) => {
                    const { href, icon: ToolIcon, landingLabelKey } = getTool(key);
                    return (
                      <li key={key}>
                        <Link
                          href={href}
                          className="inline-flex min-h-11 items-center gap-2 rounded-full border border-accent/30 bg-accent/10 px-4 text-sm font-bold text-accent-link transition-colors hover:border-accent/60"
                        >
                          <ToolIcon aria-hidden="true" className="size-4" />
                          {t(`tools.${landingLabelKey}` as Parameters<typeof t>[0])}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
                <p className="mt-3 text-sm text-muted-foreground">{step.availability}</p>
              </li>
            ))}
          </ol>

          {/* Laura's video; the hero's video link scrolls here */}
          <figure id="video" className="scroll-mt-28 lg:sticky lg:top-28 lg:self-start">
            <VslPlayer title={tVsl('title')} section="how_it_works" className="w-full" />
            <figcaption className="mt-3 text-sm text-muted-foreground">
              <span className="block font-bold text-foreground">{tVsl('title')}</span>
              {tVsl('caption')}
            </figcaption>
          </figure>
        </div>

        <div className="mt-10">
          <Button size="xl" className="w-full sm:w-auto" asChild>
            <Link
              href={tHero('ctaHref')}
              onClick={() => captureCta('how_it_works', { cta_text: tHero('cta'), landing_version: LANDING_VERSION })}
            >
              {tHero('cta')}
            </Link>
          </Button>
        </div>
      </div>
    </section>
  );
}

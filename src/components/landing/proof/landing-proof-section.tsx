'use client';

import { useEffect, useRef } from 'react';
import Image from 'next/image';
import { useInView } from 'framer-motion';
import { useTranslations } from 'next-intl';
import { Linkedin } from 'lucide-react';
import { TESTIMONIALS_META } from '@/lib/constants/testimonials';
import { LANDING_VERSION, PROOF_TESTIMONIAL_INDICES } from '../shared/constants';
import { usePostHogCapture } from '@/hooks/use-posthog-capture';

/**
 * Proof strip right under the hero: who Laura is, plus three short
 * recommendations about CV, feedback and career moves (examples in this copy).
 */
export default function LandingProofSection(): React.ReactNode {
  const t = useTranslations('landing.about');
  const tSocial = useTranslations('landing.social');

  const sectionRef = useRef<HTMLElement>(null);
  const sectionInView = useInView(sectionRef, { once: true, margin: '-100px' });
  const viewedRef = useRef(false);
  const { captureEvent } = usePostHogCapture();

  useEffect(() => {
    if (sectionInView && !viewedRef.current) {
      viewedRef.current = true;
      captureEvent('section_view', { section: 'proof', landing_version: LANDING_VERSION });
    }
  }, [sectionInView, captureEvent]);

  const quotes = PROOF_TESTIMONIAL_INDICES.map((i) => {
    const meta = TESTIMONIALS_META[i];
    const role = tSocial(`testimonials.${i}.role`);
    // Show the company only when the role does not already name it.
    const company = meta.company && !role.includes(meta.company) ? meta.company : null;
    return { ...meta, role, company, excerpt: tSocial(`testimonials.${i}.excerpt`) };
  });

  return (
    <section ref={sectionRef} id="proof" aria-labelledby="proof-title" className="bg-card py-10 md:py-12">
      <h2 id="proof-title" className="sr-only">
        {t('proofTitle')}
      </h2>
      <div className="container mx-auto grid gap-8 px-4 lg:grid-cols-[1.15fr_1fr_1fr_1fr] lg:gap-10">
        {/* Laura */}
        <div className="flex items-start gap-4">
          <Image
            src="/images/laura-lifestyle.webp"
            alt={t('photoAlt')}
            width={80}
            height={80}
            className="size-16 shrink-0 rounded-full object-cover md:size-20"
          />
          <div>
            <p className="font-display text-lg font-bold text-foreground">{t('title')}</p>
            <p className="text-sm text-foreground">{t('role')}</p>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{t('bio')}</p>
          </div>
        </div>

        {/* Recommendations */}
        {quotes.map((quote) => (
          <figure key={quote.name} className="flex flex-col">
            <blockquote className="text-base leading-relaxed text-foreground">
              <p>“{quote.excerpt}”</p>
            </blockquote>
            <figcaption className="mt-4 flex items-center gap-3">
              {quote.image && (
                <Image
                  src={quote.image}
                  alt=""
                  width={36}
                  height={36}
                  className="size-9 shrink-0 rounded-full object-cover"
                />
              )}
              <span className="min-w-0 text-sm">
                <span className="flex items-center gap-1.5 font-bold text-foreground">
                  {quote.name}
                  <Linkedin aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="sr-only">{tSocial('testimonialSource')}</span>
                </span>
                <span className="block text-muted-foreground">{quote.role}</span>
                {quote.company && <span className="block text-muted-foreground">{quote.company}</span>}
              </span>
            </figcaption>
          </figure>
        ))}
      </div>
    </section>
  );
}

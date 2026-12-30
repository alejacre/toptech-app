'use client';

import { useId, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { m, AnimatePresence } from 'framer-motion';
import { collapsibleSection } from '@/lib/constants/animations';
import { useTranslations } from 'next-intl';
import { SectionHeader } from '../shared/section-header';
import { RevealWrapper } from '../shared/reveal-wrapper';
import { Button } from '@/components/ui/button';
import { SPACING } from '@/lib/constants/design-tokens';
import { cn } from '@/lib/utils';

interface FaqItem {
  question: string;
  answer: string;
}

function FaqAccordionItem({ item, index }: { item: FaqItem; index: number }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const triggerId = `${id}-trigger`;
  const panelId = `${id}-panel`;

  return (
    <RevealWrapper delay={0.05 * index}>
      <div className="border-b border-border/40">
        <h3 className="m-0">
          <Button
            variant="ghost"
            id={triggerId}
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen(!open)}
            className="h-auto min-h-11 w-full justify-between whitespace-normal p-0 text-left hover:bg-transparent"
          >
            <span className="py-3.5 pr-4 font-display font-bold text-foreground text-sm md:py-5 md:text-base">
              {item.question}
            </span>
            <ChevronDown
              aria-hidden="true"
              className={cn('size-5 text-muted-foreground flex-shrink-0 transition-transform', open && 'rotate-180')}
            />
          </Button>
        </h3>
        <AnimatePresence>
          {open && (
            <m.div
              {...collapsibleSection}
              transition={{ duration: 0.2 }}
              id={panelId}
              role="region"
              aria-labelledby={triggerId}
              className="overflow-hidden"
            >
              <p className="pb-5 text-sm text-muted-foreground leading-relaxed">{item.answer}</p>
            </m.div>
          )}
        </AnimatePresence>
      </div>
    </RevealWrapper>
  );
}

export default function LandingFaqSection(): React.ReactNode {
  const t = useTranslations('landing.faq');
  const items = t.raw('items') as FaqItem[];

  return (
    <section id="faq" aria-labelledby="faq-title" className={SPACING.section.sm}>
      <div className="container mx-auto px-4 max-w-2xl">
        <SectionHeader id="faq-title" title={t('title')} align="center" />

        <div className="border-t border-border/40">
          {items.map((item, i) => (
            <FaqAccordionItem key={i} item={item} index={i} />
          ))}
        </div>
      </div>
    </section>
  );
}

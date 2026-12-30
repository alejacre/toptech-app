'use client';

import { useState } from 'react';
import { m, AnimatePresence } from 'framer-motion';
import { ChevronDown } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { collapsibleSection, fadeInUp } from '@/lib/constants/animations';
import { FREE_PLAN_COPY_VALUES } from '@/lib/constants/billing';

interface FaqItem {
  question: string;
  answer: string;
}

interface FaqCategory {
  label: string;
  items: FaqItem[];
}

const CATEGORY_KEYS = ['fitForYou', 'whatsIncluded', 'trust'] as const;

function FaqAccordionItem({ item }: { item: FaqItem }): React.ReactNode {
  const [open, setOpen] = useState(false);

  return (
    <div className="border-b border-border/40">
      <Button
        variant="ghost"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="h-auto w-full justify-between whitespace-normal p-0 text-left hover:bg-transparent"
      >
        <span className="min-w-0 flex-1 break-words py-3.5 pr-4 font-display font-bold text-foreground text-sm">
          {item.question}
        </span>
        <ChevronDown
          className={`size-4 text-muted-foreground flex-shrink-0 transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </Button>
      <AnimatePresence>
        {open && (
          <m.div {...collapsibleSection} transition={{ duration: 0.2 }} className="overflow-hidden">
            <p className="pb-4 text-sm text-muted-foreground leading-relaxed">{item.answer}</p>
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function PricingFaqSection(): React.ReactNode {
  const t = useTranslations('pages.pricing.faq');

  return (
    <div>
      <m.div {...fadeInUp} className="text-center mb-10">
        <h2 className="font-display text-2xl md:text-3xl font-bold tracking-tight text-foreground">{t('title')}</h2>
      </m.div>

      <div className="grid lg:grid-cols-3 gap-8 lg:gap-10">
        {CATEGORY_KEYS.map((catKey, colIndex) => {
          const category = t.raw(`categories.${catKey}`) as FaqCategory;

          return (
            <m.div key={catKey} {...fadeInUp} transition={{ ...fadeInUp.transition, delay: 0.1 + colIndex * 0.1 }}>
              <h3 className="font-display text-base font-bold text-foreground mb-4">{category.label}</h3>
              <div className="border-t border-border/40">
                {category.items.map((item, i) => (
                  <FaqAccordionItem
                    key={i}
                    // Formatted, not raw, so the Free numbers come from the plan tables.
                    item={{ ...item, answer: t(`categories.${catKey}.items.${i}.answer`, FREE_PLAN_COPY_VALUES) }}
                  />
                ))}
              </div>
            </m.div>
          );
        })}
      </div>
    </div>
  );
}

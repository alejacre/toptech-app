'use client';

import {
  Google,
  Meta,
  Microsoft,
  Netflix,
  Salesforce,
  AmazonWebServicesDark,
  AmazonWebServicesLight,
  IBM,
  LinkedIn,
  UberDark,
  UberLight,
} from '@ridemountainpig/svgl-react';
import { m } from 'framer-motion';
import { Briefcase } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { getStaggerProps, pillHover } from '@/lib/constants/animations';
import { AmazonLogo, AppleLogo, BcgLogo, LorealLogo, RevolutLogo } from '@/lib/icons/company-logos';
import type { CompanyType } from '@/lib/ai/prompts/mock-interview/types';
import { brandName, NAMED_COMPANIES } from '@/lib/voice-interview/companies';

const ICON_CLS = 'size-6';
const ICON_CLS_HERO = 'size-8';
// Wordmarks are wider than tall: keep the icon row height and let the width follow.
const WORDMARK_CLS = 'h-6 w-auto max-w-28';

// Logos keep their own marks; the selection state uses the shared accent.
const COMPANY_ICONS: Record<CompanyType, React.ReactNode> = {
  general: <Briefcase className={cn(ICON_CLS_HERO, 'text-accent-link')} />,
  amazon: <AmazonLogo className={ICON_CLS} />,
  apple: <AppleLogo className={cn(ICON_CLS, 'fill-foreground')} />,
  aws: (
    <>
      <AmazonWebServicesLight className={cn(ICON_CLS, 'dark:hidden')} />
      <AmazonWebServicesDark className={cn(ICON_CLS, 'hidden dark:block')} />
    </>
  ),
  bcg: <BcgLogo className={cn(WORDMARK_CLS, 'dark:fill-foreground')} />,
  google: <Google className={ICON_CLS} />,
  ibm: <IBM className={ICON_CLS} />,
  linkedin: <LinkedIn className={ICON_CLS} />,
  loreal: <LorealLogo className={cn('h-5 w-auto max-w-28', 'fill-foreground')} />,
  meta: <Meta className={ICON_CLS} />,
  microsoft: <Microsoft className={ICON_CLS} />,
  netflix: <Netflix className={ICON_CLS} />,
  revolut: <RevolutLogo className={cn(ICON_CLS, 'fill-foreground')} />,
  salesforce: <Salesforce className={ICON_CLS} />,
  // svgl's *Dark marks are the white versions for dark backgrounds; swap by theme
  uber: (
    <>
      <UberLight className={cn(ICON_CLS, 'dark:hidden')} />
      <UberDark className={cn(ICON_CLS, 'hidden dark:block')} />
    </>
  ),
};

const SELECTED_CLASSES = 'border-accent bg-accent/10';

interface CompanyPillSelectorProps {
  selected: CompanyType | null;
  onSelect: (company: CompanyType) => void;
}

export { COMPANY_ICONS };

export function CompanyPillSelector({ selected, onSelect }: CompanyPillSelectorProps) {
  const t = useTranslations('tools.mockInterview.companies');

  const isGeneralSelected = selected === 'general';

  return (
    <div className="space-y-4">
      {/* General hero card */}
      <m.button
        type="button"
        aria-pressed={isGeneralSelected}
        onClick={() => onSelect('general')}
        whileHover={{ y: -2 }}
        whileTap={{ scale: 0.98 }}
        className={cn(
          'w-full px-5 py-4 rounded-lg border transition-all text-left',
          isGeneralSelected ? SELECTED_CLASSES : 'bg-secondary hover:shadow-sm',
        )}
      >
        <div>
          <span className="font-display font-bold text-base text-foreground block">{t('general.name')}</span>
          <span className="text-xs text-muted-foreground">{t('general.description')}</span>
        </div>
      </m.button>

      {/* Company grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-2.5">
        {NAMED_COMPANIES.map((company, index) => {
          const isSelected = selected === company;
          const stagger = getStaggerProps(index, 0.03);

          return (
            <m.button
              key={company}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onSelect(company)}
              initial={stagger.initial}
              animate={stagger.animate}
              transition={stagger.transition}
              whileHover={pillHover.whileHover}
              whileTap={pillHover.whileTap}
              className={cn(
                'flex flex-col items-center gap-2 px-3 py-4 rounded-lg border transition-all',
                isSelected ? SELECTED_CLASSES : 'bg-secondary hover:shadow-sm',
              )}
            >
              <div className="h-8 min-w-8 flex items-center justify-center">{COMPANY_ICONS[company]}</div>
              <span className="text-center text-xs text-foreground">{brandName(company)}</span>
            </m.button>
          );
        })}
      </div>
    </div>
  );
}

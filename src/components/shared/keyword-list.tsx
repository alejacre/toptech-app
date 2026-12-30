'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { STATUS_COLORS } from '@/lib/constants/design-tokens';

const KEYWORD_TONES = {
  found: STATUS_COLORS.success,
  missing: STATUS_COLORS.danger,
} as const;

/** A phone shows this many keywords until the reader asks for the rest. */
const MOBILE_KEYWORD_LIMIT = 6;

type KeywordGroupProps = {
  keywords: string[];
  variant: 'found' | 'missing';
  title: string;
};

export function KeywordGroup({ keywords, variant, title }: KeywordGroupProps): React.ReactNode {
  const t = useTranslations('tools.common.buttons');
  const [expanded, setExpanded] = useState(false);
  if (keywords.length === 0) return null;
  const tone = KEYWORD_TONES[variant];
  const hidden = expanded ? 0 : keywords.length - MOBILE_KEYWORD_LIMIT;

  return (
    <div>
      <h3 className="mb-2.5 text-sm font-bold text-foreground">{title}</h3>
      <ul className="flex flex-wrap gap-2">
        {keywords.map((keyword, i) => (
          <li
            key={i}
            className={cn(
              'rounded-lg px-3 py-1.5 text-sm',
              tone.bgSubtle,
              tone.text,
              !expanded && i >= MOBILE_KEYWORD_LIMIT && 'max-sm:hidden',
            )}
          >
            {keyword}
          </li>
        ))}
      </ul>
      {hidden > 0 && (
        <Button variant="ghost" size="sm" className="mt-2 min-h-11 sm:hidden" onClick={() => setExpanded(true)}>
          {t('showMore', { count: hidden })}
        </Button>
      )}
    </div>
  );
}

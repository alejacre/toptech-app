'use client';

import { useTranslations } from 'next-intl';
import { BeforeAfter } from '@/components/tools/before-after';
import { ExpandableCard } from '@/components/tools/expandable-card';
import { ImpactLabel } from '@/components/tools/impact-label';
import type { CVRoastResponse } from '@/lib/types';

type QuickWinsSectionProps = {
  quickWins: CVRoastResponse['quickWins'];
  expandedSections: Record<string, boolean>;
  onToggleSection: (name: string) => void;
  /** Free plan: positions whose rewrite was left out of this roast. */
  locked?: ReadonlySet<number>;
};

export function QuickWinsSection({
  quickWins,
  expandedSections,
  onToggleSection,
  locked,
}: QuickWinsSectionProps): React.ReactNode {
  const t = useTranslations('tools.cvRoast.results');
  const tPreview = useTranslations('tools.cvRoast.freePreview');
  const lockedLabels = { label: tPreview('lockedRewrite'), cta: tPreview('unlock') };
  return (
    <div className="divide-y divide-border">
      {quickWins.map((item, i) => {
        const itemKey = `quickWin-${i}`;

        return (
          <ExpandableCard
            key={i}
            expanded={expandedSections[itemKey] ?? false}
            onToggle={() => onToggleSection(itemKey)}
            header={
              <>
                <span className="min-w-0 flex-1 text-left text-base text-foreground">{item.title || item.action}</span>
                <ImpactLabel impact={item.impact} />
              </>
            }
          >
            {item.title && <p className="break-words text-base text-foreground md:text-sm">{item.action}</p>}
            <BeforeAfter
              beforeLabel={t('currentLabel')}
              before={item.before}
              afterLabel={t('suggestionLabel')}
              after={item.after}
              lockedLabels={locked?.has(i) ? lockedLabels : undefined}
            />
          </ExpandableCard>
        );
      })}
    </div>
  );
}

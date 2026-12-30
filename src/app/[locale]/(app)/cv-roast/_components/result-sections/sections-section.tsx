'use client';

import { ScoreCircle } from '@/components/shared/score-circle';
import { useTranslations } from 'next-intl';
import { BeforeAfter } from '@/components/tools/before-after';
import { ExpandableCard } from '@/components/tools/expandable-card';
import type { CVRoastResponse } from '@/lib/types';

type SectionsSectionProps = {
  sections: CVRoastResponse['sections'];
  expandedSections: Record<string, boolean>;
  onToggleSection: (name: string) => void;
  /** Free plan: positions whose rewrite was left out of this roast. */
  locked?: ReadonlySet<number>;
};

export function SectionsSection({
  sections,
  expandedSections,
  onToggleSection,
  locked,
}: SectionsSectionProps): React.ReactNode {
  const t = useTranslations('tools.cvRoast.results');
  const tPreview = useTranslations('tools.cvRoast.freePreview');
  const lockedLabels = { label: tPreview('lockedRewrite'), cta: tPreview('unlock') };

  return (
    <div className="divide-y divide-border">
      {sections.map((section, i) => (
        <ExpandableCard
          key={section.name}
          staggerIndex={i}
          expanded={expandedSections[section.name] ?? false}
          onToggle={() => onToggleSection(section.name)}
          header={
            <>
              <ScoreCircle score={section.score} size="sm" />
              <span className="break-words text-base text-foreground">{section.name}</span>
            </>
          }
        >
          <p className="break-words text-base text-foreground md:text-sm">{section.verdict}</p>
          <BeforeAfter
            beforeLabel={t('currentLabel')}
            before={section.current}
            afterLabel={t('suggestionLabel')}
            after={section.rewrite}
            lockedLabels={locked?.has(i) ? lockedLabels : undefined}
          />
        </ExpandableCard>
      ))}
    </div>
  );
}

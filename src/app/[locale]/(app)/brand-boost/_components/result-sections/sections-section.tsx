'use client';

import { ScoreCircle } from '@/components/shared/score-circle';
import { useTranslations } from 'next-intl';
import { ExpandableCard } from '@/components/tools/expandable-card';
import type { LinkedInReviewResponse } from '@/lib/types';

type SectionsSectionProps = {
  sections: LinkedInReviewResponse['sections'];
  expandedSections: Record<string, boolean>;
  onToggleSection: (name: string) => void;
};

function PointList({ title, points }: { title: string; points: string[] }): React.ReactNode {
  if (points.length === 0) return null;
  return (
    <div>
      <h3 className="mb-1 text-xs text-muted-foreground">{title}</h3>
      <ul className="list-disc space-y-1 pl-5 text-sm text-foreground marker:text-muted-foreground">
        {points.map((point, j) => (
          <li key={j}>{point}</li>
        ))}
      </ul>
    </div>
  );
}

export function SectionsSection({
  sections,
  expandedSections,
  onToggleSection,
}: SectionsSectionProps): React.ReactNode {
  const t = useTranslations('tools.brandBoost.results');

  return (
    <>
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
                <span className="text-base text-foreground">{section.name}</span>
              </>
            }
          >
            {/* Current content if available */}
            {section.current && (
              <div>
                <p className="mb-1 text-xs text-muted-foreground">{t('current')}</p>
                <p className="text-sm text-muted-foreground">{section.current}</p>
              </div>
            )}

            <div className="space-y-3">
              <PointList title={t('goods')} points={section.goods} />
              <PointList title={t('issues')} points={section.issues} />
              <PointList title={t('suggestions')} points={section.suggestions} />
            </div>
          </ExpandableCard>
        ))}
      </div>
    </>
  );
}

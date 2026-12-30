'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { BeforeAfter } from '@/components/tools/before-after';
import { ExpandableCard } from '@/components/tools/expandable-card';
import type { MockInterviewResponse } from '@/lib/types';
import { ResultSectionHeader } from './result-section-header';

interface ImprovementsSectionProps {
  improvements: MockInterviewResponse['improvements'];
}

export function ImprovementsSection({ improvements }: ImprovementsSectionProps) {
  const t = useTranslations('tools.mockInterview.results');
  const [expandedIndex, setExpandedIndex] = useState<number | null>(0);

  return (
    <div className="space-y-4">
      <ResultSectionHeader title={t('improvementsTitle')} />
      <div className="divide-y divide-border">
        {improvements.map((improvement, index) => (
          <ExpandableCard
            key={improvement.tip}
            expanded={expandedIndex === index}
            onToggle={() => setExpandedIndex(expandedIndex === index ? null : index)}
            header={<span className="text-base text-foreground">{improvement.category}</span>}
          >
            <p className="text-foreground">{improvement.tip}</p>
            <BeforeAfter
              beforeLabel={t('before')}
              before={improvement.original || t('emptyOriginal')}
              afterLabel={t('after')}
              after={improvement.improved}
            />
          </ExpandableCard>
        ))}
      </div>
    </div>
  );
}

'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { FilterTabs } from '@/components/shared/filter-tabs';
import { oneOf, useQueryParam } from '@/hooks/use-query-param';
import { ResultsHeader } from '@/components/shared/results-header';
import { ResponsiveSection } from '@/components/shared/responsive-section';
import type { MockInterviewResponse } from '@/lib/types';
import type { SeniorityLevel } from '@/lib/constants/form-options';
import { getScoreMaxes, type QuestionType } from '@/lib/ai/prompts/mock-interview-prompts';
import type { CompanyType } from '@/lib/ai/prompts/mock-interview/types';
import {
  ScoreSection,
  ContentSection,
  StructureSection,
  ImpactSection,
  CompanyFitSection,
  ImprovementsSection,
  ImprovedResponseSection,
  SummarySection,
  FluencySection,
  type FluencyMetricsView,
} from './result-sections';

interface TabbedResultsProps {
  result: MockInterviewResponse;
  company: string;
  /** Company the candidate typed for the generic bank. */
  companyName?: string;
  onBack: () => void;
  questionType?: QuestionType;
  seniorityLevel?: SeniorityLevel;
  /** Measured spoken-delivery metrics (#2); present only for Whisper voice responses. */
  fluencyMetrics?: FluencyMetricsView;
}

const TAB_IDS = ['score', 'content', 'structure', 'impact', 'fit', 'improvements'] as const;
type TabId = (typeof TAB_IDS)[number];

/** One answer from before the voice interview, kept to read from the history. */
export function TabbedResults({
  result,
  company,
  companyName,
  onBack,
  questionType,
  seniorityLevel,
  fluencyMetrics,
}: TabbedResultsProps) {
  const t = useTranslations('tools.mockInterview.results');
  const tMock = useTranslations('tools.mockInterview');
  const [activeTab, setActiveTab] = useQueryParam('tab', TAB_IDS[0], oneOf(TAB_IDS));
  const companyLabel =
    companyName ||
    (company === 'general' ? t('defaultCompanyName') : tMock(`companies.${company as CompanyType}.name`));
  // Section maxima follow the seniority rubric the answer was graded with.
  const maxes = getScoreMaxes(seniorityLevel);

  function renderTabContent(tabId: TabId) {
    switch (tabId) {
      case 'score':
        return <ScoreSection result={result} seniorityLevel={seniorityLevel} />;
      case 'content':
        return <ContentSection analysis={result.contentAnalysis} maxScore={maxes.content} />;
      case 'structure':
        return (
          <StructureSection
            analysis={result.structureAnalysis}
            maxScore={maxes.structure}
            questionType={questionType}
          />
        );
      case 'impact':
        return <ImpactSection analysis={result.impactAnalysis} maxScore={maxes.impact} />;
      case 'fit':
        return <CompanyFitSection analysis={result.companyFitAnalysis} company={companyLabel} maxScore={maxes.fit} />;
      case 'improvements':
        return <ImprovementsSection improvements={result.improvements} />;
    }
  }

  return (
    <div className="space-y-6">
      <ResultsHeader title="Mock Interview" />

      <FilterTabs
        items={TAB_IDS.map((id) => ({ id, label: t(`steps.${id}`) }))}
        activeId={activeTab}
        onChange={(id) => setActiveTab(id as TabId)}
        size="sm"
        scrollable
        className="-mx-2 px-2"
      />

      <ResponsiveSection>{renderTabContent(activeTab)}</ResponsiveSection>

      {fluencyMetrics && (
        <ResponsiveSection>
          <FluencySection metrics={fluencyMetrics} />
        </ResponsiveSection>
      )}
      <ResponsiveSection>
        <ImprovedResponseSection improvedResponse={result.improvedResponse} />
      </ResponsiveSection>
      <ResponsiveSection>
        <SummarySection result={result} />
      </ResponsiveSection>

      <Button onClick={onBack} variant="outline" size="lg" className="w-full">
        {t('buttons.back')}
      </Button>
    </div>
  );
}

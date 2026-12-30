'use client';

import { useTranslations } from 'next-intl';
import { getTool, toolHrefForJob, type ToolId } from '@/lib/tool-catalogue';
import { NextStepLink } from './next-step-link';
import type { Id } from '../../../convex/_generated/dataModel';

interface Suggestion {
  /** Under `tools.smartNextSteps`. */
  labelKey: string;
  tool: ToolId;
}

type Feature = 'cv' | 'salary' | 'linkedin';

/** What to try after a result, by tool and score; a low score first suggests fixing what was scored. */
function getSuggestions(feature: Feature, score: number | undefined): Suggestion[] {
  const low = (threshold: number) => score !== undefined && score < threshold;
  switch (feature) {
    case 'cv':
      return [
        ...(low(70) ? [{ labelKey: 'improveCv', tool: 'resumeBuilder' as const }] : []),
        { labelKey: 'generateCoverLetter', tool: 'coverLetter' },
        { labelKey: 'prepareInterview', tool: 'mockInterview' },
      ];
    case 'linkedin':
      return [
        ...(low(60) ? [{ labelKey: 'profileNeedsWork', tool: 'brandBoost' as const }] : []),
        { labelKey: 'analyzeCv', tool: 'cvRoast' },
        { labelKey: 'checkSalaryRange', tool: 'salary' },
      ];
    case 'salary':
      return [
        { labelKey: 'prepareNegotiation', tool: 'mockInterview' },
        { labelKey: 'generateCoverLetter', tool: 'coverLetter' },
      ];
  }
}

interface SmartNextStepsProps {
  feature: Feature;
  score?: number;
  jobId?: Id<'jobApplications'> | null;
}

export function SmartNextSteps({ feature, score, jobId = null }: SmartNextStepsProps) {
  const t = useTranslations('tools.smartNextSteps');
  const suggestions = getSuggestions(feature, score).slice(0, 3);
  if (suggestions.length === 0) return null;

  return (
    <div className="space-y-2 mt-6">
      <h2 className="font-display text-lg font-bold text-foreground">{t('title')}</h2>
      {suggestions.map((s) => {
        const href = toolHrefForJob(getTool(s.tool), jobId);
        return (
          <NextStepLink key={href} href={href}>
            {t(s.labelKey)}
          </NextStepLink>
        );
      })}
    </div>
  );
}

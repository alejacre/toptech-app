'use client';

import { useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { AuthGate } from '@/components/auth/auth-gate';
import { EntitlementGate } from '@/components/auth/entitlement-gate';
import { FeatureJobError } from '@/components/shared/feature-job-error';
import { FeaturePageShell } from '@/components/shared/feature-page-shell';
import { PlanLimitAlert } from '@/components/shared/plan-limit-alert';
import type { AiJobStatus } from '@/hooks/use-ai-job';
import { getTool, type ToolId } from '@/lib/tool-catalogue';
import type { ToolRun, ToolRunView } from '@/lib/tool-run/use-tool-run';
import { WizardProgressSlot } from './wizard-progress';

/** `errors.featureNames.*` key each tool's failure report names. */
const REPORT_NAME_KEY: Partial<Record<ToolId, string>> = {
  cvRoast: 'cvAnalysis',
  salary: 'salaryAnalysis',
  brandBoost: 'linkedinAnalysis',
  coverLetter: 'coverLetter',
  mockInterview: 'mockInterview',
};

type RunState = Pick<ToolRun, 'view' | 'error' | 'planLimited' | 'retry' | 'jobStatus' | 'jobStartedAt'>;

interface ToolPageProps {
  tool: ToolId;
  /** What the tool does, in one line. The title is the tool's name, the same as in the menu. */
  subtitle: string;
  /** The run from `useToolRun`; a page with its own flow passes `view` (and nothing else) instead. */
  run?: RunState;
  view?: ToolRunView;
  jobStatus?: AiJobStatus | null;
  jobStartedAt?: number;
  /** What a guest sees instead of the form. */
  preview: ReactNode;
  /** Whether the form sits behind the plan's remaining uses (false for a tool metered elsewhere). */
  entitlementGated?: boolean;
  /** Above the alerts, e.g. the linked job application. */
  banner?: ReactNode;
  form: ReactNode;
  result: ReactNode;
  sessions?: ReactNode;
}

/**
 * The page every AI tool renders: header and history, then by view the form
 * (behind sign-in and the plan, with the plan notice and the run's error above
 * it), the job's progress, or the result. Wizards show their step bar in the
 * page's progress slot (`WizardProgress`).
 */
export function ToolPage({
  tool,
  subtitle,
  run,
  view = run?.view ?? 'form',
  jobStatus = run?.jobStatus,
  jobStartedAt = run?.jobStartedAt,
  preview,
  entitlementGated = true,
  banner,
  form,
  result,
  sessions,
}: ToolPageProps) {
  const tNav = useTranslations('nav');
  const tFeatureNames = useTranslations('errors.featureNames');
  const entry = getTool(tool);
  const [progressSlot, setProgressSlot] = useState<HTMLElement | null>(null);
  const reportNameKey = REPORT_NAME_KEY[tool];

  const content = (
    <>
      {banner}
      {run?.planLimited && <PlanLimitAlert />}
      {run?.error && (
        <FeatureJobError
          message={run.error}
          onRetry={run.retry}
          reportFeatureName={reportNameKey ? tFeatureNames(reportNameKey) : undefined}
        />
      )}
      {form}
    </>
  );

  return (
    <WizardProgressSlot.Provider value={progressSlot}>
      <FeaturePageShell
        title={entry.navLabelKey ? tNav(entry.navLabelKey) : ''}
        subtitle={subtitle}
        hasResult={view === 'result'}
        isLoading={view === 'loading'}
        jobStatus={jobStatus}
        jobStartedAt={jobStartedAt}
        featureKey={entry.featureKey}
        progressContent={<div ref={setProgressSlot} />}
        formContent={
          <AuthGate previewContent={preview} feature={entry.billingKey ?? undefined}>
            {entitlementGated ? <EntitlementGate featureKey={entry.featureKey}>{content}</EntitlementGate> : content}
          </AuthGate>
        }
        resultContent={result}
        sidebarContent={sessions}
      />
    </WizardProgressSlot.Provider>
  );
}

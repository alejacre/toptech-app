'use client';

import { useState } from 'react';
import { useQuery } from 'convex/react';
import { useTranslations, useLocale } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import type { Locale } from '@/i18n/routing';
import { api } from '../../../../../convex/_generated/api';
import type { Id } from '../../../../../convex/_generated/dataModel';
import { SalarySample } from '@/components/auth/guest-preview-samples';
import { ToolPage } from '@/components/tools/tool-page';
import { JobAppBanner } from '@/components/tools/job-app-banner';
import { PastSessions } from '@/components/shared/past-sessions';
import { SmartNextSteps } from '@/components/shared/smart-next-steps';
import { LinkRunPrompt } from '@/components/job-search/link-run-prompt';
import { analytics } from '@/lib/analytics';
import { usePrefillOnce } from '@/hooks/use-tool-prefill';
import { prefillFromRoleParam, prefillSalaryForm } from '@/lib/tool-run/prefill';
import { useToolRun } from '@/lib/tool-run/use-tool-run';
import type { SalaryFormData } from '@/lib/types';
import { DEFAULT_PAY_PERIOD, DEFAULT_SALARY_COUNTRY_CODE, DEFAULT_SALARY_CURRENCY_CODE } from '@/lib/salary/config';
import { SalaryWizard } from './_components/salary-wizard';
import { SalaryResult } from './_components/salary-result';

function createDefaultFormData(locale: Locale): SalaryFormData {
  return {
    role: '',
    companyOrSector: '',
    location: '',
    yearsExperience: '4',
    level: 'senior',
    workMode: 'hybrid',
    countryCode: DEFAULT_SALARY_COUNTRY_CODE,
    currencyCode: DEFAULT_SALARY_CURRENCY_CODE,
    payPeriod: DEFAULT_PAY_PERIOD,
    currentSalary: undefined,
    locale,
  };
}

export default function SalaryPageClient() {
  const t = useTranslations('features.salary');
  const locale = useLocale() as Locale;

  const searchParams = useSearchParams();
  const jobAppId = searchParams.get('jobId') as Id<'jobApplications'> | null;
  const jobApp = useQuery(api.jobApplications.getById, jobAppId ? { id: jobAppId } : 'skip');
  const recentSessions = useQuery(api.salaryAnalyses.getMyRecent);

  const [formData, setFormData] = useState<SalaryFormData>(() =>
    prefillFromRoleParam(createDefaultFormData(locale), searchParams.get('role')),
  );
  const [privacyConsent, setPrivacyConsent] = useState(false);
  usePrefillOnce({ jobAppId, jobApp }, (sources) => setFormData((prev) => prefillSalaryForm(prev, sources)));

  const updateField = <K extends keyof SalaryFormData>(key: K, value: SalaryFormData[K]): void => {
    setFormData((prev) => ({ ...prev, [key]: value }));
  };

  const run = useToolRun({
    tool: 'salary',
    endpoint: '/api/salary-insights',
    resultQuery: api.salaryAnalyses.getById,
    fallbackErrorKey: 'errors.api.salaryAnalysis',
    onComplete: () => analytics.salaryAnalysisCompleted(),
  });
  const analysis = run.row;

  function handleSubmit(): void {
    if (!formData.role) return;
    analytics.salaryAnalysisStarted();
    void run.start(() => ({
      ...formData,
      yearsExperience: Number(formData.yearsExperience),
      jobDescription: jobApp?.jobDescription || undefined,
      locale,
      jobApplicationId: jobApp?._id,
    }));
  }

  function handleReset(): void {
    setFormData(createDefaultFormData(locale));
    setPrivacyConsent(false);
    run.reset();
  }

  return (
    <ToolPage
      tool="salary"
      subtitle={t('subtitle')}
      run={run}
      preview={<SalarySample />}
      banner={jobApp && <JobAppBanner company={jobApp.company} role={jobApp.role} />}
      form={
        <SalaryWizard
          formData={formData}
          onFieldChange={updateField}
          privacyConsent={privacyConsent}
          onPrivacyConsentChange={setPrivacyConsent}
          onSubmit={handleSubmit}
          isFormValid={!!formData.role}
          ctaLabel={t('cta')}
          loading={run.busy}
        />
      }
      sessions={recentSessions?.length ? <PastSessions toolType="salary" sessions={recentSessions} /> : undefined}
      result={
        analysis && (
          <>
            <SalaryResult analysis={analysis} onReset={handleReset} />
            {!jobAppId && <LinkRunPrompt feature="salary" resultId={analysis._id} />}
            <SmartNextSteps feature="salary" jobId={jobAppId} />
          </>
        )
      }
    />
  );
}

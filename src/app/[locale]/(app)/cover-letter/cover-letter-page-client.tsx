'use client';

import { useState, useCallback } from 'react';
import { useQuery } from 'convex/react';
import { useTranslations, useLocale } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import type { Locale } from '@/i18n/routing';
import { api } from '../../../../../convex/_generated/api';
import type { Id } from '../../../../../convex/_generated/dataModel';
import { CoverLetterSample } from '@/components/auth/guest-preview-samples';
import { ToolPage } from '@/components/tools/tool-page';
import { JobAppBanner } from '@/components/tools/job-app-banner';
import { NextStepsBanner } from '@/components/shared/next-steps-banner';
import { PastSessions } from '@/components/shared/past-sessions';
import { LinkRunPrompt } from '@/components/job-search/link-run-prompt';
import { analytics } from '@/lib/analytics';
import { usePrefillOnce } from '@/hooks/use-tool-prefill';
import { useAdjustOnChange } from '@/hooks/use-adjust-on-change';
import { resumeDocumentToText } from '@/lib/resume/document-text';
import { defaultCvPick, usesSavedResume } from '@/lib/job-search/prefill';
import { prefillLetterTarget } from '@/lib/tool-run/prefill';
import { useToolRun } from '@/lib/tool-run/use-tool-run';
import { CoverLetterWizard } from './_components/cover-letter-wizard';
import { CoverLetterResult } from './_components/cover-letter-result';

type Tone = 'professional' | 'enthusiastic' | 'concise' | 'creative';

export default function CoverLetterPageClient() {
  const t = useTranslations('tools.coverLetter');
  const locale = useLocale() as Locale;
  const searchParams = useSearchParams();
  const jobAppId = searchParams.get('jobId') as Id<'jobApplications'> | null;

  const jobApp = useQuery(api.jobApplications.getById, jobAppId ? { id: jobAppId } : 'skip');
  const recentRoasts = useQuery(api.cvRoasts.getMyRecent);
  const recentCoverLetters = useQuery(api.coverLetters.getMyRecent);
  const myJobs = useQuery(api.jobApplications.getMyJobSummaries);

  const [company, setCompany] = useState('');
  const [role, setRole] = useState('');
  const [jobDescription, setJobDescription] = useState('');
  const [cvContent, setCvContent] = useState('');
  const [tone, setTone] = useState<Tone>('professional');
  const [privacyConsent, setPrivacyConsent] = useState(false);
  const [selectedRoastId, setSelectedRoastId] = useState<string | null>(null);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const selectedRoast = useQuery(
    api.cvRoasts.getById,
    selectedRoastId ? { id: selectedRoastId as Id<'cvRoasts'> } : 'skip',
  );
  // The list carries no text (jobApplicationDetails): the picked application's description comes from getById.
  const pickedJob = useQuery(
    api.jobApplications.getById,
    selectedJobId ? { id: selectedJobId as Id<'jobApplications'> } : 'skip',
  );

  const prefill = usePrefillOnce({ jobAppId, jobApp }, (sources) => {
    const target = prefillLetterTarget({ company, role, jobDescription }, sources);
    setCompany(target.company);
    setRole(target.role);
    setJobDescription(target.jobDescription);
  });

  // The saved Mi CV is the letter's CV once it loads.
  const [cvPrefilled, setCvPrefilled] = useState(false);
  const savedResumeId = prefill?.latestResume?.id;
  const savedResume = useQuery(
    api.resumeDocuments.getById,
    savedResumeId && !cvPrefilled ? { id: savedResumeId } : 'skip',
  );
  const [savedResumeText, setSavedResumeText] = useState<string | null>(null);
  if (prefill && !cvPrefilled && (!savedResumeId || savedResume !== undefined)) {
    setCvPrefilled(true);
    if (!cvContent && savedResume) {
      const text = resumeDocumentToText(savedResume);
      setCvContent(text);
      setSavedResumeText(text);
    }
  }
  // An analysis with no text (scanned PDF) leaves the Mi CV text in place, so it is still what is sent.
  const savedResumeInUse = usesSavedResume({
    cvContent,
    savedResumeText,
    selectedRoastId: selectedRoast && !selectedRoast.cvContent.trim() ? null : selectedRoastId,
  });

  // Without Mi CV, the newest analyzed CV is preselected once; the user can still change it.
  const [cvPickDefaulted, setCvPickDefaulted] = useState(false);
  const [autoPickedRoastId, setAutoPickedRoastId] = useState<string | null>(null);
  const [roastsWithoutText, setRoastsWithoutText] = useState<string[]>([]);
  if (cvPrefilled && !cvPickDefaulted && recentRoasts !== undefined) {
    setCvPickDefaulted(true);
    const pick = defaultCvPick(recentRoasts, { selectedRoastId, cvContent });
    if (pick) {
      setSelectedRoastId(pick);
      setAutoPickedRoastId(pick);
    }
  }
  // A scanned PDF is stored with no text: when the preselected analysis turns
  // out empty, move on to the next one with text, or to none.
  if (autoPickedRoastId && selectedRoast?._id === autoPickedRoastId && !selectedRoast.cvContent.trim()) {
    const skipped = [...roastsWithoutText, autoPickedRoastId];
    const next = defaultCvPick(recentRoasts, { selectedRoastId: null, cvContent }, skipped);
    setRoastsWithoutText(skipped);
    setSelectedRoastId(next);
    setAutoPickedRoastId(next);
  }
  const handleRoastIdChange = useCallback((id: string | null) => {
    setAutoPickedRoastId(null);
    setSelectedRoastId(id);
  }, []);

  // A picked analysis brings its CV text.
  useAdjustOnChange(() => {
    if (selectedRoast?.cvContent) setCvContent(selectedRoast.cvContent);
  }, [selectedRoast]);

  useAdjustOnChange(() => {
    if (pickedJob?.jobDescription) setJobDescription(pickedJob.jobDescription);
  }, [pickedJob?._id]);

  const run = useToolRun({
    tool: 'coverLetter',
    endpoint: '/api/generate-cover-letter',
    resultQuery: api.coverLetters.getById,
    fallbackErrorKey: 'errors.api.coverLetter',
    onComplete: () => analytics.coverLetterCompleted(),
  });
  const letter = run.row;

  function handleGenerate(): void {
    if (!company.trim() || !role.trim()) return;
    analytics.coverLetterStarted();
    void run.start(() => ({
      company: company.trim(),
      role: role.trim(),
      jobDescription: jobDescription.trim(),
      cvContent: cvContent.trim(),
      tone,
      locale,
      jobApplicationId: jobApp?._id || selectedJobId || undefined,
    }));
  }

  const handleJobPickerChange = useCallback(
    (id: string | null, job?: { _id: string; company: string; role: string; jobDescription?: string | null }) => {
      setSelectedJobId(id);
      if (job) {
        setCompany(job.company);
        setRole(job.role);
        if (job.jobDescription) setJobDescription(job.jobDescription);
      }
    },
    [],
  );

  /** A new letter keeps the form, so the user can change one thing and generate again. */
  function handleReset(): void {
    setPrivacyConsent(false);
    run.reset();
  }

  return (
    <ToolPage
      tool="coverLetter"
      subtitle={t('subtitle')}
      run={run}
      preview={<CoverLetterSample />}
      banner={jobApp && <JobAppBanner company={jobApp.company} role={jobApp.role} />}
      form={
        <CoverLetterWizard
          recentRoasts={recentRoasts}
          myJobs={myJobs}
          selectedRoastId={selectedRoastId}
          onRoastIdChange={handleRoastIdChange}
          savedResumeInUse={savedResumeInUse}
          selectedJobId={selectedJobId}
          onJobIdChange={handleJobPickerChange}
          hasJobApp={!!jobAppId}
          company={company}
          onCompanyChange={setCompany}
          role={role}
          onRoleChange={setRole}
          tone={tone}
          onToneChange={setTone}
          jobDescription={jobDescription}
          onJobDescriptionChange={setJobDescription}
          cvContent={cvContent}
          onCvContentChange={setCvContent}
          privacyConsent={privacyConsent}
          onPrivacyConsentChange={setPrivacyConsent}
          onSubmit={handleGenerate}
          isFormValid={!!company.trim() && !!role.trim()}
          loading={run.busy}
          ctaLabel={t('form.generate')}
          loadingLabel={t('form.generating')}
        />
      }
      sessions={
        recentCoverLetters?.length ? <PastSessions toolType="coverLetter" sessions={recentCoverLetters} /> : undefined
      }
      result={
        letter && (
          <CoverLetterResult letter={letter} onReset={handleReset}>
            <NextStepsBanner completedTool="coverLetter" jobId={jobAppId} />
            {!jobAppId && !selectedJobId && <LinkRunPrompt feature="coverLetter" resultId={letter._id} />}
          </CoverLetterResult>
        )
      }
    />
  );
}

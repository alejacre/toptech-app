'use client';

import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { useTranslations, useLocale } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import type { Locale } from '@/i18n/routing';
import { api } from '../../../../../convex/_generated/api';
import type { Id } from '../../../../../convex/_generated/dataModel';
import { CvRoastSample } from '@/components/auth/guest-preview-samples';
import { ToolPage } from '@/components/tools/tool-page';
import { JobAppBanner } from '@/components/tools/job-app-banner';
import { SmartNextSteps } from '@/components/shared/smart-next-steps';
import { PastSessions } from '@/components/shared/past-sessions';
import { parseCV, validateCVFile, extractCVPageAsImage, MAX_CV_FILE_MB } from '@/lib/parsers/pdf-parser';
import { isCvPageUnreadable, MIN_CV_TEXT_LENGTH } from '@/lib/resume/cv-text';
import { resumeDocumentToText } from '@/lib/resume/document-text';
import { analytics } from '@/lib/analytics';
import { usePrefillOnce } from '@/hooks/use-tool-prefill';
import { prefillRole } from '@/lib/tool-run/prefill';
import { UserFacingError, useToolRun } from '@/lib/tool-run/use-tool-run';
import type { BrutalityLevel } from '@/lib/constants/form-options';
import { AI_JOB_ERRORS } from '@/lib/constants/ai-job-errors';
import { CvRoastWizard } from './_components/cv-roast-wizard';
import { CvRoastResult } from './_components/cv-roast-result';

const CV_ROAST_ERROR_KEYS = { [AI_JOB_ERRORS.cvTooLong]: 'tools.cvRoast.errors.cvTooLong' };

export default function CVRoastPageClient() {
  const t = useTranslations('features.cvRoast');
  const tErrors = useTranslations('errors');
  const tTools = useTranslations('tools.cvRoast');
  const locale = useLocale() as Locale;

  const searchParams = useSearchParams();
  const jobId = searchParams.get('jobId') as Id<'jobApplications'> | null;
  const jobApp = useQuery(api.jobApplications.getById, jobId ? { id: jobId } : 'skip');
  const recentSessions = useQuery(api.cvRoasts.getMyRecent);
  const generateUploadUrl = useMutation(api.cvRoasts.generateUploadUrl);
  const attachSourceFile = useMutation(api.cvRoasts.attachSourceFile);

  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [brutalityLevel, setBrutalityLevel] = useState<BrutalityLevel>('brutal');
  const [targetRole, setTargetRole] = useState('');
  const [privacyConsent, setPrivacyConsent] = useState(false);

  const prefill = usePrefillOnce({ jobAppId: jobId, jobApp }, (sources) => setTargetRole(prefillRole(sources)));

  // The saved Mi CV can stand in for an upload (`?source=saved` preselects it).
  const savedResume = prefill?.latestResume ?? null;
  const [useSavedCv, setUseSavedCv] = useState(searchParams.get('source') === 'saved');
  const savedDoc = useQuery(
    api.resumeDocuments.getById,
    useSavedCv && savedResume && !file ? { id: savedResume.id } : 'skip',
  );
  const savedCvText = useSavedCv && !file && savedDoc ? resumeDocumentToText(savedDoc) : '';

  const run = useToolRun({
    tool: 'cvRoast',
    endpoint: '/api/roast-cv',
    resultQuery: api.cvRoasts.getById,
    fallbackErrorKey: 'errors.api.cvAnalysis',
    errorKeys: CV_ROAST_ERROR_KEYS,
    onComplete: ({ resultId }) => {
      analytics.cvRoastCompleted(brutalityLevel);
      // The server saved the roast; the original file is attached to it afterwards.
      if (file) void attachOriginal(resultId as Id<'cvRoasts'>, file);
    },
  });
  const roast = run.row;

  async function attachOriginal(id: Id<'cvRoasts'>, original: File): Promise<void> {
    try {
      const uploadUrl = await generateUploadUrl();
      const upload = await fetch(uploadUrl, {
        method: 'POST',
        headers: { 'Content-Type': original.type },
        body: original,
      });
      if (!upload.ok) return;
      const { storageId } = await upload.json();
      await attachSourceFile({ id, cvFileId: storageId });
    } catch (err) {
      console.error('CV upload failed:', err);
    }
  }

  function handleFileSelect(selected: File): void {
    setUseSavedCv(false);
    const validation = validateCVFile(selected);
    if (!validation.valid) {
      setFileError(tErrors(`validation.${validation.error}`, { maxMb: MAX_CV_FILE_MB }));
      return;
    }
    setFile(selected);
    setFileError(null);
  }

  function handleSubmit(): void {
    if (!file && !savedCvText) return;
    analytics.cvRoastStarted(brutalityLevel);
    void run.start(async () => {
      let cvText = savedCvText;
      if (file) {
        cvText = await parseCV(file).catch((err: unknown) => {
          if (isCvPageUnreadable(err)) throw new UserFacingError(tErrors('validation.cvPageUnreadable'));
          return '';
        });
      }
      // The page image goes along with the text: the roast also judges the layout.
      const cvImage = file ? await extractCVPageAsImage(file) : null;
      const isScannedPdf = cvText.length < MIN_CV_TEXT_LENGTH;
      if (isScannedPdf && !cvImage) throw new UserFacingError(tTools('errors.scannedPdf'));
      return {
        cvContent: isScannedPdf ? '[SCANNED_PDF]' : cvText,
        brutalityLevel,
        targetRole: targetRole.trim() || undefined,
        company: jobApp?.company || undefined,
        jobDescription: jobApp?.jobDescription || undefined,
        cvImage: cvImage ?? undefined,
        isScannedPdf,
        locale,
        jobApplicationId: jobApp?._id,
      };
    });
  }

  function handleReset(): void {
    setFile(null);
    setUseSavedCv(false);
    setFileError(null);
    setTargetRole('');
    setPrivacyConsent(false);
    run.reset();
  }

  return (
    <ToolPage
      tool="cvRoast"
      subtitle={t('subtitle')}
      run={run}
      preview={<CvRoastSample />}
      banner={jobApp && <JobAppBanner company={jobApp.company} role={jobApp.role} />}
      form={
        <CvRoastWizard
          file={file}
          onFileSelect={handleFileSelect}
          onFileClear={() => {
            setFile(null);
            setUseSavedCv(false);
          }}
          savedResumeTitle={savedResume?.title ?? null}
          usingSavedResume={useSavedCv && !!savedResume && !file}
          onUseSavedResume={() => setUseSavedCv(true)}
          brutalityLevel={brutalityLevel}
          onBrutalityChange={setBrutalityLevel}
          targetRole={targetRole}
          onTargetRoleChange={(v) => setTargetRole(v.slice(0, 200))}
          privacyConsent={privacyConsent}
          onPrivacyConsentChange={setPrivacyConsent}
          onSubmit={handleSubmit}
          isFormValid={!!file || !!savedCvText}
          error={fileError}
          ctaLabel={t('cta')}
        />
      }
      sessions={recentSessions?.length ? <PastSessions toolType="cv" sessions={recentSessions} /> : undefined}
      result={
        roast && (
          <>
            <CvRoastResult roast={roast} onReset={handleReset} />
            <SmartNextSteps feature="cv" score={roast.analysis.overallScore} jobId={jobId} />
          </>
        )
      }
    />
  );
}

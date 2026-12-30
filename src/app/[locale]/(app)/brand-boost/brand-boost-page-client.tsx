'use client';

import { useState, useCallback } from 'react';
import { useQuery } from 'convex/react';
import { useTranslations, useLocale } from 'next-intl';
import type { Locale } from '@/i18n/routing';
import { api } from '../../../../../convex/_generated/api';
import { BrandBoostSample } from '@/components/auth/guest-preview-samples';
import { ToolPage } from '@/components/tools/tool-page';
import { PastSessions } from '@/components/shared/past-sessions';
import { SmartNextSteps } from '@/components/shared/smart-next-steps';
import { analytics } from '@/lib/analytics';
import { AI_JOB_ERRORS } from '@/lib/constants/ai-job-errors';
import type { LinkedInReviewResponse } from '@/lib/types';
import type { CompressedImage } from '@/lib/utils/image-compression';
import { maxMb, LINKEDIN_PDF_RULE } from '@/lib/utils/upload-rules';
import { TOOL_REQUEST_ERRORS } from '@/lib/utils/ai-job-error-copy';
import { validateLinkedInPDF, validateLinkedInScreenshot, parseLinkedInPDF } from '@/lib/parsers/linkedin-parser';
import { usePrefillOnce } from '@/hooks/use-tool-prefill';
import { prefillRole } from '@/lib/tool-run/prefill';
import { UserFacingError, useToolRun } from '@/lib/tool-run/use-tool-run';
import { BrandBoostWizard, type UploadMode } from './_components/brand-boost-wizard';
import { BrandBoostResult } from './_components/brand-boost-result';

const ANALYTICS_MODE = { screenshots: 'screenshot', pdf: 'pdf' } as const;

export default function BrandBoostPageClient() {
  const t = useTranslations('features.personalBrand');
  const tErrors = useTranslations('errors');
  const locale = useLocale() as Locale;
  const recentSessions = useQuery(api.linkedinReviews.getMyRecent);

  // `error` is inline field and file validation, rendered by the wizard.
  const [error, setError] = useState<string | null>(null);
  const [uploadMode, setUploadMode] = useState<UploadMode | null>(null);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [screenshotFile, setScreenshotFile] = useState<File | null>(null);
  const [screenshotPreview, setScreenshotPreview] = useState<string | null>(null);
  const [profileScreenshots, setProfileScreenshots] = useState<CompressedImage[]>([]);
  const [targetRole, setTargetRole] = useState('');
  const [profileRole, setProfileRole] = useState('');
  const [privacyConsent, setPrivacyConsent] = useState(false);

  usePrefillOnce({ jobAppId: null, jobApp: null }, (sources) => {
    const role = prefillRole(sources);
    setProfileRole(role);
    if (!targetRole) setTargetRole(role);
  });

  const run = useToolRun({
    tool: 'brandBoost',
    endpoint: '/api/analyze-linkedin',
    resultQuery: api.linkedinReviews.getById,
    fallbackErrorKey: 'errors.api.linkedinAnalysis',
    errorKeys: {
      [AI_JOB_ERRORS.malformedToolOutput]: 'errors.personalBrand.malformedOutput',
      [TOOL_REQUEST_ERRORS.payloadTooLarge]:
        uploadMode === 'screenshots'
          ? 'errors.personalBrand.screenshotsTooLarge'
          : 'errors.personalBrand.imageTooLarge',
    },
    onComplete: ({ data }) => {
      if (!uploadMode) return;
      const score = (data as Partial<LinkedInReviewResponse> | undefined)?.overallScore;
      analytics.linkedinReviewCompleted(ANALYTICS_MODE[uploadMode], typeof score === 'number' ? score : undefined);
    },
  });
  const review = run.row;

  const handleAddProfileScreenshot = useCallback((image: CompressedImage) => {
    setProfileScreenshots((prev) => [...prev, image]);
    setError(null);
  }, []);

  const handleRemoveProfileScreenshot = useCallback((index: number) => {
    setProfileScreenshots((prev) => prev.filter((_, i) => i !== index));
  }, []);

  function handlePDFSelect(file: File): void {
    const check = validateLinkedInPDF(file);
    if (!check.valid) {
      setError(
        check.reason === 'size'
          ? tErrors('validation.cvFileTooLarge', { maxMb: maxMb(LINKEDIN_PDF_RULE) })
          : tErrors('validation.invalidFileType'),
      );
      return;
    }
    setPdfFile(file);
    setError(null);
  }

  function handleScreenshotSelect(file: File): void {
    const check = validateLinkedInScreenshot(file);
    if (!check.valid) {
      setError(tErrors(check.reason === 'size' ? 'personalBrand.imageTooLarge' : 'personalBrand.invalidImageType'));
      return;
    }
    setScreenshotFile(file);
    setScreenshotPreview(URL.createObjectURL(file));
    setError(null);
  }

  function clearUploads(): void {
    setPdfFile(null);
    setScreenshotFile(null);
    if (screenshotPreview) {
      URL.revokeObjectURL(screenshotPreview);
      setScreenshotPreview(null);
    }
    setProfileScreenshots([]);
  }

  function removeScreenshot(): void {
    setScreenshotFile(null);
    if (screenshotPreview) {
      URL.revokeObjectURL(screenshotPreview);
      setScreenshotPreview(null);
    }
  }

  function handleModeChange(mode: UploadMode): void {
    setUploadMode(mode);
    clearUploads();
    setTargetRole(profileRole);
    setError(null);
  }

  const trimmedTargetRole = targetRole.trim();

  function validationError(): string | null {
    if (!uploadMode) return tErrors('personalBrand.invalidMode');
    if (trimmedTargetRole.length < 2) return tErrors('personalBrand.targetRoleRequired');
    if (uploadMode === 'screenshots' && profileScreenshots.length < 2)
      return tErrors('personalBrand.tooFewScreenshots');
    if (uploadMode === 'pdf' && !pdfFile) return tErrors('personalBrand.pdfRequired');
    return null;
  }

  function handleSubmit(): void {
    const invalid = validationError();
    if (invalid || !uploadMode) {
      setError(invalid);
      return;
    }
    setError(null);
    analytics.linkedinReviewStarted(ANALYTICS_MODE[uploadMode]);
    void run.start(async () => {
      const formData = new FormData();
      formData.append('locale', locale);
      formData.append('targetRole', trimmedTargetRole);
      formData.append('privacyConsent', String(privacyConsent));
      formData.append('uploadMode', uploadMode);
      if (uploadMode === 'screenshots') {
        const screenshots = profileScreenshots.map((img) => ({ base64: img.base64, mediaType: 'image/jpeg' }));
        formData.append('profileScreenshots', JSON.stringify(screenshots));
      } else {
        const pdfContent = pdfFile ? await parseLinkedInPDF(pdfFile) : '';
        if (pdfContent.length < 50) throw new UserFacingError(tErrors('personalBrand.invalidPdf'));
        formData.append('pdfContent', pdfContent);
        if (screenshotFile) formData.append('screenshotFile', screenshotFile);
      }
      return formData;
    });
  }

  function handleReset(): void {
    setError(null);
    setUploadMode(null);
    clearUploads();
    setPrivacyConsent(false);
    run.reset();
  }

  return (
    <ToolPage
      tool="brandBoost"
      subtitle={t('subtitle')}
      run={run}
      preview={<BrandBoostSample />}
      form={
        <BrandBoostWizard
          uploadMode={uploadMode}
          onModeChange={handleModeChange}
          pdfFile={pdfFile}
          onPDFSelect={handlePDFSelect}
          onPDFClear={() => setPdfFile(null)}
          screenshotFile={screenshotFile}
          screenshotPreview={screenshotPreview}
          onScreenshotSelect={handleScreenshotSelect}
          onScreenshotClear={removeScreenshot}
          profileScreenshots={profileScreenshots}
          onAddProfileScreenshot={handleAddProfileScreenshot}
          onRemoveProfileScreenshot={handleRemoveProfileScreenshot}
          targetRole={targetRole}
          onTargetRoleChange={setTargetRole}
          privacyConsent={privacyConsent}
          onPrivacyConsentChange={setPrivacyConsent}
          onSubmit={handleSubmit}
          isFormValid={validationError() === null}
          loading={run.busy}
          error={error}
        />
      }
      sessions={recentSessions?.length ? <PastSessions toolType="linkedin" sessions={recentSessions} /> : undefined}
      result={
        review && (
          <>
            <BrandBoostResult review={review} onReset={handleReset} />
            <SmartNextSteps feature="linkedin" score={review.analysis.overallScore} />
          </>
        )
      }
    />
  );
}

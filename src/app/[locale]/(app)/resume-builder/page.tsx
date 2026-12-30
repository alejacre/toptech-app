'use client';

import { Suspense, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useMutation, useQuery } from 'convex/react';
import { useSearchParams } from 'next/navigation';
import { Link, useRouter } from '@/i18n/navigation';
import type { Id } from '../../../../../convex/_generated/dataModel';
import { api } from '../../../../../convex/_generated/api';
import { EMPTY_RESUME_CONTENT } from '@/lib/resume/empty-content';
import type { Locale } from '@/i18n/routing';
import { FeaturePageShell } from '@/components/shared/feature-page-shell';
import { useFeatureRemaining } from '@/hooks/use-entitlements';
import { useErrorReporter } from '@/hooks/use-error-reporter';
import { useGuestFirstAuth } from '@/hooks/use-guest-first-auth';
import ResumeBuilderLoading from './loading';
import { StartScreen, type StartSettings } from './_components/start/start-screen';
import { ResumeDocumentsList } from './_components/resume-documents-list';
import { LegacyImportList } from './_components/legacy-import-list';
import { useResumeExtract } from './_hooks/use-resume-extract';
import { writeLocalDraft } from './_hooks/use-local-draft';
import { useResumeMaterials } from './_hooks/use-resume-materials';
import { combineCvWithMaterial } from '@/lib/resume/cv-intake';
import { parseCV } from '@/lib/parsers/pdf-parser';
import type { ExtractSettings, ExtractSource } from './_hooks/use-resume-extract';

function ResumeBuilderContent() {
  const t = useTranslations('tools.resumeBuilder');
  const tErrors = useTranslations('tools.resumeBuilder.errors');
  const tVariants = useTranslations('tools.resumeBuilder.variants');
  const tMaterial = useTranslations('tools.resumeBuilder.material');
  const searchParams = useSearchParams();
  const jobId = searchParams.get('jobId') as Id<'jobApplications'> | null;
  const roastIdParam = searchParams.get('roastId') as Id<'cvRoasts'> | null;
  const locale = useLocale() as Locale;
  const router = useRouter();
  const reportError = useErrorReporter();
  const { isAuthenticated } = useGuestFirstAuth();

  const jobApp = useQuery(api.jobApplications.getById, jobId && isAuthenticated ? { id: jobId } : 'skip');
  const documents = useQuery(api.resumeDocuments.getMyRecent, isAuthenticated ? {} : 'skip');
  const recentRoasts = useQuery(api.cvRoasts.getMyRecent, isAuthenticated ? {} : 'skip');
  const assistsRemaining = useFeatureRemaining('resume');
  const createDocument = useMutation(api.resumeDocuments.create);
  const extract = useResumeExtract();
  const material = useResumeMaterials(isAuthenticated);

  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [readingFiles, setReadingFiles] = useState(false);

  /** A new document with its target set; `interview` opens the guided questions on it. */
  const create = async (settings: StartSettings, interview: boolean) => {
    setCreating(true);
    setCreateError(null);
    const targetRole = settings.targetRole.trim();
    try {
      const id = await createDocument({
        title: targetRole ? t('start.defaultTitle', { role: targetRole }) : t('badge'),
        locale,
        targetRole: targetRole || undefined,
        careerLevel: settings.careerLevel,
        // The target role is the person's own headline until they change it.
        ...(targetRole
          ? {
              content: { ...EMPTY_RESUME_CONTENT, header: { headline: targetRole } },
              userEditedPaths: ['header.headline'],
            }
          : {}),
      });
      router.push(interview ? `/resume-builder/${id}?interview=contact` : `/resume-builder/${id}`);
    } catch (err) {
      setCreateError(tErrors('createFailed'));
      reportError({ feature: 'resumeBuilder', errorType: 'api_error', error: err, phase: 'resume_document_create' });
      setCreating(false);
    }
  };

  /**
   * Read the CV and any other documents chosen with it in one extraction. The
   * extra documents can also stay in "Mi material" for later assists; the CV
   * itself does not, its text is already the document.
   */
  const extractWithMaterial = async (
    source: ExtractSource,
    title: string,
    settings: ExtractSettings,
    extraFiles: File[],
    keepAsMaterial: boolean,
  ) => {
    if (source.kind !== 'file' || extraFiles.length === 0) return extract.start(source, title, settings);
    if (readingFiles) return;
    // Reading several files takes a moment before the extraction starts; keep the form busy meanwhile.
    setReadingFiles(true);
    const combined = await combineCvWithMaterial(source.file, extraFiles, parseCV).finally(() =>
      setReadingFiles(false),
    );
    if (keepAsMaterial) void material.addRead(combined.extras);
    return extract.start(combined.source, title, settings);
  };

  const startGuestInterview = (settings: StartSettings) => {
    const targetRole = settings.targetRole.trim();
    writeLocalDraft({
      content: { ...EMPTY_RESUME_CONTENT, header: targetRole ? { headline: targetRole } : {} },
      targetRole,
      careerLevel: settings.careerLevel,
      step: 'contact',
      updatedAt: Date.now(),
    });
    router.push('/resume-builder/new');
  };

  return (
    <FeaturePageShell
      title={t('badge')}
      subtitle={t('subtitle')}
      hasResult={false}
      isLoading={extract.isLoading}
      jobStatus={extract.jobStatus}
      jobStartedAt={extract.jobStartedAt}
      featureKey="resume"
      hasHistory={false}
      formContent={
        <div className="space-y-8">
          {jobId && jobApp && documents && documents.length > 0 && (
            <section aria-labelledby="pick-base-title" className="space-y-3">
              <div>
                <h2 id="pick-base-title" className="font-display text-lg font-bold text-foreground">
                  {tVariants('pickBase', { role: jobApp.role, company: jobApp.company })}
                </h2>
                <p className="text-sm text-muted-foreground">{tVariants('pickBaseHint')}</p>
              </div>
              <ul className="grid gap-2 sm:grid-cols-2">
                {documents.map((doc) => (
                  <li key={doc.id}>
                    <Link
                      href={`/resume-builder/${doc.id}?duplicateFor=${jobId}`}
                      className="flex min-h-11 items-center justify-between gap-2 rounded-lg border border-border bg-card px-3 py-2 text-sm hover:border-accent/60"
                    >
                      <span className="truncate font-normal text-foreground">{doc.title}</span>
                      <span className="shrink-0 text-xs text-accent-link">{tVariants('use')}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {isAuthenticated && documents && documents.length > 0 && <ResumeDocumentsList documents={documents} />}
          {isAuthenticated && <LegacyImportList />}
          <StartScreen
            isAuthenticated={isAuthenticated}
            recentRoasts={recentRoasts}
            assistsRemaining={isAuthenticated ? assistsRemaining : undefined}
            defaultRoastId={roastIdParam}
            extracting={extract.isLoading || readingFiles}
            error={extract.error ?? createError}
            onDismissError={() => {
              extract.dismissError();
              setCreateError(null);
            }}
            onExtract={(source, title, settings, extraFiles, keepAsMaterial) =>
              void extractWithMaterial(source, title, settings, extraFiles, keepAsMaterial)
            }
            onScratch={(settings) => (isAuthenticated ? void create(settings, true) : startGuestInterview(settings))}
            onBlank={(settings) => void create(settings, false)}
            creating={creating}
          />
          {material.errors.length > 0 && (
            <ul className="space-y-1 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
              {material.errors.map((error) => (
                <li key={`${error.file}-${error.reason}`}>
                  {tMaterial(`errors.${error.reason}`, { file: error.file })}
                </li>
              ))}
            </ul>
          )}
        </div>
      }
      resultContent={null}
    />
  );
}

export default function ResumeBuilderPage() {
  return (
    <Suspense fallback={<ResumeBuilderLoading />}>
      <ResumeBuilderContent />
    </Suspense>
  );
}

'use client';

import { use, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { useTranslations } from 'next-intl';
import { ArrowLeft, Copy, PencilLine, Trash2 } from 'lucide-react';
import { Link, useRouter } from '@/i18n/navigation';
import { useSearchParams } from 'next/navigation';
import { api } from '../../../../../../convex/_generated/api';
import type { Id } from '../../../../../../convex/_generated/dataModel';
import { DetailPageLoading, DetailPageNotFound, DetailPageUnauthorized } from '@/components/shared/detail-page-states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { useCurrentUser } from '@/hooks/use-current-user';
import { useFeatureRemaining } from '@/hooks/use-entitlements';
import { useErrorReporter } from '@/hooks/use-error-reporter';
import { RESUME_DOCUMENT_LIMITS } from '../../../../../../convex/lib/resumeDocumentValidators';
import { SaveStatus } from '../_components/save-status';
import { DuplicateForm } from '../_components/duplicate-form';
import { Studio } from '../_components/studio/studio';
import { DocumentInterview } from '../_components/interview/document-interview';
import { interviewSteps, type InterviewStep } from '../_components/interview/interview';
import { NextStepsBanner } from '@/components/shared/next-steps-banner';
import { ContextualFeedback } from '@/components/shared/contextual-feedback';
import type { SaveState } from '../_hooks/use-document-autosave';

type PageProps = { params: Promise<{ id: string }> };

export default function ResumeDocumentPage({ params }: PageProps) {
  const { id } = use(params);
  const t = useTranslations('tools.resumeBuilder.document');
  const tEditor = useTranslations('tools.resumeBuilder.editor');
  const tVariants = useTranslations('tools.resumeBuilder.variants');
  const tStudio = useTranslations('tools.resumeBuilder.studio');
  const searchParams = useSearchParams();
  const router = useRouter();
  const reportError = useErrorReporter();
  const { isLoading: sessionLoading, isAuthenticated } = useCurrentUser();
  const docId = id as Id<'resumeDocuments'>;
  const doc = useQuery(api.resumeDocuments.getById, isAuthenticated ? { id: docId } : 'skip');
  const updateSections = useMutation(api.resumeDocuments.updateSections);
  const removeDocument = useMutation(api.resumeDocuments.remove);
  const assistsRemaining = useFeatureRemaining('resume');
  const sourceRoast = useQuery(api.cvRoasts.getById, doc?.sourceRoastId ? { id: doc.sourceRoastId } : 'skip');

  // `?interview=<step>` runs the guided questions on this document; `?imported=1` opens the review.
  const interviewParam = searchParams.get('interview') as InterviewStep | null;
  const imported = searchParams.get('imported') === '1';
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [titleDraft, setTitleDraft] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  // `?duplicateFor=<jobId>` opens the duplicate form preselected (from the job tracker).
  const duplicateFor = searchParams.get('duplicateFor') as Id<'jobApplications'> | null;
  const [showDuplicate, setShowDuplicate] = useState(duplicateFor !== null);
  const [exported, setExported] = useState(false);
  const variants = useQuery(api.resumeDocuments.getVariants, isAuthenticated ? { id: docId } : 'skip');

  if (sessionLoading) return <DetailPageLoading />;
  if (!isAuthenticated) return <DetailPageUnauthorized isAuthenticated={false} />;
  if (doc === undefined) return <DetailPageLoading />;
  // getById returns null for both "missing" and "not yours": never reveal which.
  if (doc === null) return <DetailPageNotFound title={t('notFound')} subtitle={t('notFoundHint')} />;

  const commitTitle = async () => {
    const next = titleDraft?.trim();
    setTitleDraft(null);
    if (!next || next === doc.title) return;
    try {
      await updateSections({ id: doc._id, title: next, patch: {}, userEditedPaths: doc.userEditedPaths });
    } catch (err) {
      reportError({ feature: 'resumeBuilder', errorType: 'api_error', error: err, phase: 'resume_document_rename' });
    }
  };

  const interviewStep =
    interviewParam && interviewSteps(doc.careerLevel).includes(interviewParam) ? interviewParam : null;
  const leaveInterview = () => router.replace(`/resume-builder/${doc._id}`);

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await removeDocument({ id: doc._id });
      router.push('/resume-builder');
    } catch (err) {
      setDeleting(false);
      reportError({ feature: 'resumeBuilder', errorType: 'api_error', error: err, phase: 'resume_document_delete' });
    }
  };

  return (
    <div className="container mx-auto max-w-7xl space-y-5 px-4 py-4 md:py-8">
      <div className="flex items-center justify-between gap-2">
        <Button asChild variant="ghost" size="sm" className="gap-1.5 text-muted-foreground">
          <Link href="/resume-builder">
            <ArrowLeft className="size-4" />
            {t('back')}
          </Link>
        </Button>
        <div className="flex shrink-0 items-center gap-1">
          <SaveStatus state={saveState} />
          <Button
            variant="ghost"
            size="icon-sm"
            className="text-muted-foreground"
            aria-label={tVariants('duplicate')}
            aria-expanded={showDuplicate}
            onClick={() => setShowDuplicate((v) => !v)}
          >
            <Copy className="size-4" />
          </Button>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground hover:text-destructive"
                aria-label={tEditor('delete')}
              >
                <Trash2 className="size-4" />
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>{tEditor('deleteTitle')}</AlertDialogTitle>
                <AlertDialogDescription>{tEditor('deleteBody')}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>{tEditor('cancel')}</AlertDialogCancel>
                <AlertDialogAction
                  onClick={() => void handleDelete()}
                  disabled={deleting}
                  className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                >
                  {deleting ? tEditor('deleting') : tEditor('deleteConfirm')}
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </div>

      {/* Title: click to rename, Enter or blur to commit */}
      {titleDraft === null ? (
        <button
          type="button"
          onClick={() => setTitleDraft(doc.title)}
          className="group min-h-11 text-left"
          aria-label={`${tEditor('rename')}: ${doc.title}`}
        >
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground md:text-3xl">
            {doc.title}
            <PencilLine className="ml-2 inline size-4 text-muted-foreground" />
          </h1>
        </button>
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void commitTitle();
          }}
        >
          <label htmlFor="document-title" className="sr-only">
            {tEditor('titleLabel')}
          </label>
          <Input
            id="document-title"
            autoFocus
            value={titleDraft}
            maxLength={RESUME_DOCUMENT_LIMITS.title}
            onChange={(event) => setTitleDraft(event.target.value)}
            onBlur={() => void commitTitle()}
            className="font-display text-2xl font-extrabold md:text-3xl"
          />
        </form>
      )}

      {showDuplicate && (
        <DuplicateForm
          documentId={doc._id}
          currentTitle={doc.title}
          defaultJobId={duplicateFor}
          onCancel={() => setShowDuplicate(false)}
        />
      )}

      {(doc.parentDocumentId || (variants && variants.length > 0)) && (
        <nav aria-label={tVariants('variantsTitle')} className="flex flex-wrap items-center gap-2 text-xs">
          {doc.parentDocumentId && (
            <Link
              href={`/resume-builder/${doc.parentDocumentId}`}
              className="inline-flex min-h-9 items-center rounded-lg border border-border px-2.5 py-1 text-muted-foreground hover:border-accent/50"
            >
              {tVariants('original')}
            </Link>
          )}
          {variants?.map((variant) => (
            <Link
              key={variant.id}
              href={`/resume-builder/${variant.id}`}
              className="inline-flex min-h-9 items-center rounded-lg border border-border px-2.5 py-1 text-muted-foreground hover:border-accent/50"
            >
              {variant.title}
            </Link>
          ))}
        </nav>
      )}

      {interviewStep ? (
        <DocumentInterview
          key={doc._id}
          doc={doc}
          assistsRemaining={assistsRemaining}
          step={interviewStep}
          onStepChange={(step) => router.replace(`/resume-builder/${doc._id}?interview=${step}`)}
          onFinish={leaveInterview}
        />
      ) : (
        <>
          {imported && (
            <p role="status" className="rounded-lg bg-muted p-3 text-sm text-foreground">
              {tStudio('importedNote')}
            </p>
          )}
          <Studio
            key={doc._id}
            doc={doc}
            assistsRemaining={assistsRemaining}
            roastQuickWins={sourceRoast?.analysis.quickWins}
            onSaveStateChange={setSaveState}
            onDuplicate={() => {
              setShowDuplicate(true);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onExported={() => setExported(true)}
            initialTab={imported ? 'review' : 'edit'}
          />
        </>
      )}

      {exported && <NextStepsBanner completedTool="resumeBuilder" jobId={doc.jobApplicationId ?? null} />}

      <ContextualFeedback feature="resumeBuilder" analysisId={doc._id} />
    </div>
  );
}

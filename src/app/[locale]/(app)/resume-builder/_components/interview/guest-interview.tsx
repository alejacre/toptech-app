'use client';

import { useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { useMutation } from 'convex/react';
import { api } from '../../../../../../../convex/_generated/api';
import { Link, useRouter } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { ErrorAlert } from '@/components/shared/error-alert';
import { DetailPageLoading } from '@/components/shared/detail-page-states';
import { getAuthNavigationHref } from '@/lib/auth/redirect';
import { useCurrentLocationRedirect } from '@/components/auth/use-current-location-redirect';
import { useGuestFirstAuth } from '@/hooks/use-guest-first-auth';
import { useErrorReporter } from '@/hooks/use-error-reporter';
import { filledLeafPaths } from '@/lib/resume/edited-paths';
import type { Locale } from '@/i18n/routing';
import { clearLocalDraft, readLocalDraft, useLocalDraft, type LocalDraft } from '../../_hooks/use-local-draft';
import { Interview, interviewSteps } from './interview';

/**
 * The guided interview for someone without an account. Answers stay in this
 * browser; the first AI step, or finishing, asks for a free account, and on
 * return the draft becomes their document and the interview continues there.
 */
export function GuestInterview() {
  const router = useRouter();
  const { isLoading, isAuthenticated } = useGuestFirstAuth();
  const [initial] = useState<LocalDraft | null>(readLocalDraft);

  useEffect(() => {
    if (!initial) router.replace('/resume-builder');
  }, [initial, router]);

  if (!initial || isLoading) return <DetailPageLoading />;
  if (isAuthenticated) return <SaveDraftAsDocument draft={initial} />;
  return <GuestInterviewForm initial={initial} />;
}

function GuestInterviewForm({ initial }: { initial: LocalDraft }) {
  const t = useTranslations('tools.resumeBuilder.interview');
  const locale = useLocale();
  const router = useRouter();
  const redirect = useCurrentLocationRedirect();
  const { draft, update } = useLocalDraft(initial);
  const [finished, setFinished] = useState(false);
  const signupHref = getAuthNavigationHref('/auth/signup', { redirect });
  const loginHref = getAuthNavigationHref('/auth/login', { redirect });

  return (
    <div className="container mx-auto max-w-6xl space-y-6 px-4 py-4 md:py-8">
      {finished ? (
        <section
          aria-labelledby="save-title"
          className="mx-auto max-w-lg space-y-3 rounded-lg border border-border bg-card p-6 text-center"
        >
          <h1 id="save-title" className="font-display text-2xl font-extrabold tracking-tight text-foreground">
            {t('guest.saveTitle')}
          </h1>
          <p className="text-sm text-muted-foreground">{t('guest.saveBody')}</p>
          <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
            <Button asChild>
              <Link href={signupHref}>{t('signup')}</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={loginHref}>{t('login')}</Link>
            </Button>
          </div>
          <Button type="button" variant="ghost" size="sm" onClick={() => setFinished(false)}>
            {t('guest.keepEditing')}
          </Button>
        </section>
      ) : (
        <Interview
          content={draft.content}
          careerLevel={draft.careerLevel}
          targetRole={draft.targetRole}
          documentLocale={locale}
          onSection={(key, value) => update({ content: { ...draft.content, [key]: value } })}
          onRemove={(key, value) => update({ content: { ...draft.content, [key]: value } })}
          ai={{ mode: 'signin', signupHref, loginHref }}
          onConvert={() => undefined}
          onDraftSummary={() => undefined}
          step={draft.step}
          onStepChange={(step) => update({ step })}
          onFinish={() => setFinished(true)}
          onExit={() => router.push('/resume-builder')}
        />
      )}
      <p className="text-center text-xs text-muted-foreground">{t('guest.localNote')}</p>
    </div>
  );
}

/**
 * Back from signing up: confirm, then the draft becomes a document and the
 * interview resumes on it. The confirmation matters on a shared computer,
 * where the draft in this browser may be someone else's.
 */
function SaveDraftAsDocument({ draft }: { draft: LocalDraft }) {
  const t = useTranslations('tools.resumeBuilder.interview.guest');
  const router = useRouter();
  const [confirmed, setConfirmed] = useState(false);
  if (confirmed) return <CreateFromDraft draft={draft} />;
  const who = draft.content.header.name?.trim() || draft.targetRole.trim();
  return (
    <section aria-labelledby="adopt-title" className="container mx-auto max-w-lg space-y-3 px-4 py-12 text-center">
      <h1 id="adopt-title" className="font-display text-2xl font-extrabold tracking-tight text-foreground">
        {t('adoptTitle')}
      </h1>
      <p className="text-sm text-muted-foreground">{who ? t('adoptBodyNamed', { name: who }) : t('adoptBody')}</p>
      <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
        <Button type="button" onClick={() => setConfirmed(true)}>
          {t('adoptSave')}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            clearLocalDraft();
            router.replace('/resume-builder');
          }}
        >
          {t('adoptDiscard')}
        </Button>
      </div>
    </section>
  );
}

function CreateFromDraft({ draft }: { draft: LocalDraft }) {
  const t = useTranslations('tools.resumeBuilder');
  const locale = useLocale() as Locale;
  const router = useRouter();
  const reportError = useErrorReporter();
  const create = useMutation(api.resumeDocuments.create);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // One create per attempt, even when React runs the effect twice in development.
  const startedFor = useRef(-1);

  useEffect(() => {
    if (startedFor.current === attempt) return;
    startedFor.current = attempt;
    const role = draft.targetRole.trim();
    create({
      title: role ? t('start.defaultTitle', { role }) : t('badge'),
      locale,
      content: draft.content,
      // Everything in the draft was typed by the person; mark each field, not the whole document.
      userEditedPaths: filledLeafPaths(draft.content),
      targetRole: role || undefined,
      careerLevel: draft.careerLevel,
    })
      .then((id) => {
        clearLocalDraft();
        const steps = interviewSteps(draft.careerLevel);
        const step = steps.includes(draft.step) ? draft.step : 'contact';
        router.replace(`/resume-builder/${id}?interview=${step}`);
      })
      .catch((err) => {
        setFailed(true);
        reportError({ feature: 'resumeBuilder', errorType: 'api_error', error: err, phase: 'resume_draft_save' });
      });
  }, [attempt, create, draft, locale, reportError, router, t]);

  if (failed) {
    return (
      <div className="container mx-auto max-w-lg space-y-3 px-4 py-12">
        <ErrorAlert message={t('errors.draftSaveFailed')} />
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setFailed(false);
            setAttempt((n) => n + 1);
          }}
        >
          {t('editor.retry')}
        </Button>
      </div>
    );
  }
  return <DetailPageLoading />;
}

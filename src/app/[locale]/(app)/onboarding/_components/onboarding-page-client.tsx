'use client';

import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { m, AnimatePresence } from 'framer-motion';
import { useTranslations, useLocale } from 'next-intl';
import { api } from '../../../../../../convex/_generated/api';
import { AuthGate } from '@/components/auth/auth-gate';

import { Button } from '@/components/ui/button';
import { Link, useRouter } from '@/i18n/navigation';
import { InterviewInput } from '@/components/voice-answer/interview-input';
import { fadeInUp, stepVariants } from '@/lib/constants/animations';
import { useJourneyProgress } from '@/lib/contexts/journey-progress';
import { getNextRecommendedTool } from '@/lib/tool-catalogue';
import { ProfileView } from './profile-view';
import {
  QUICK_QUESTIONS,
  ASPIRATION_QUESTIONS,
  ROLE_GROUP_KEYS,
  getOpeningQuestion,
  getProfileSummaryItems,
} from './onboarding-questions';
import { useOnboardingWizard } from './use-onboarding-wizard';
import { OptionCardQuestion } from './option-card-question';
import { ConversationHistory, ProgressBar, LoadingSpinner } from './wizard-elements';
import { AddFirstJobStep } from './add-first-job-step';
import { useOnboardingAnalytics } from './use-onboarding-analytics';
import { ProfileGenerationProgress } from './profile-generation-progress';

// Main component

function OnboardingContent() {
  const [redoMode, setRedoMode] = useState(false);
  const profile = useQuery(api.onboarding.getMyProfile);
  const analytics = useOnboardingAnalytics();
  const telemetrySource = profile === null ? 'new' : redoMode ? 'redo' : null;
  const {
    state,
    dispatch,
    reset,
    isRestoringDraft,
    resumedFromDraft,
    canGoBack,
    bottomRef,
    progressCurrent,
    progressTotal,
    currentFollowUpQuestion,
    handleQuickAnswer,
    handleAspirationAnswer,
    retryProfile,
    handleOpeningSubmit,
    handleFollowUpSubmit,
    showProgress,
    profileJob,
  } = useOnboardingWizard({ analytics, telemetrySource });
  const skipOnboarding = useMutation(api.onboarding.skipOnboarding);
  const t = useTranslations('onboarding');
  const tJourney = useTranslations('dashboard.journey');
  const locale = useLocale();
  const { push } = useRouter();
  const { history, hasProfile } = useJourneyProgress();

  const [skipFailed, setSkipFailed] = useState(false);

  async function handleSkip() {
    setSkipFailed(false);
    try {
      await skipOnboarding();
      analytics.skipped();
      push('/job-search');
    } catch {
      setSkipFailed(true);
      analytics.error({ step: 'mode_selection' });
    }
  }

  const skipError = skipFailed && (
    <p role="alert" className="text-sm text-destructive">
      {t('error.generic')}
    </p>
  );

  // ─── Draft lookup (avoid flashing mode selection before we know) ──

  if (isRestoringDraft || profile === undefined) {
    return (
      <div className="flex justify-center py-16">
        <LoadingSpinner />
      </div>
    );
  }

  // ─── Profile view (existing profile, not in redo mode or mid-flow) ──

  if (profile && !redoMode && !resumedFromDraft) {
    return (
      <ProfileView
        profile={profile}
        onRedo={() => {
          setRedoMode(true);
        }}
      />
    );
  }

  // ─── Mode selection step ────────────────────────────────────────

  if (state.step === 'modeSelection') {
    return (
      <div className="max-w-2xl mx-auto px-4 py-8 space-y-8">
        <m.div {...fadeInUp} className="text-center">
          <h1 className="font-display text-2xl md:text-3xl font-extrabold text-foreground">
            {t('modeSelection.title')}
          </h1>
        </m.div>

        <m.div {...fadeInUp} className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-lg mx-auto">
          <m.button
            type="button"
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => dispatch({ type: 'SELECT_MODE', mode: 'quick' })}
            className="p-6 rounded-lg border border-border bg-card hover:border-accent/50 hover:bg-accent/5 transition-all text-left group cursor-pointer"
          >
            <h2 className="font-display text-lg font-bold text-foreground mb-0.5">{t('modeSelection.quick.title')}</h2>
            <p className="text-sm text-muted-foreground">{t('modeSelection.quick.time')}</p>
          </m.button>

          <m.button
            type="button"
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            onClick={() => dispatch({ type: 'SELECT_MODE', mode: 'interview' })}
            className="p-6 rounded-lg border border-border bg-card hover:border-accent/50 hover:bg-accent/5 transition-all text-left group cursor-pointer"
          >
            <h2 className="font-display text-lg font-bold text-foreground mb-0.5">
              {t('modeSelection.interview.title')}
            </h2>
            <p className="text-sm text-muted-foreground">{t('modeSelection.interview.time')}</p>
          </m.button>
        </m.div>

        <m.div {...fadeInUp} className="text-center">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleSkip}
            className="text-muted-foreground hover:text-foreground transition-colors underline underline-offset-2 h-auto"
          >
            {t('skip')}
          </Button>
          {skipError}
        </m.div>
      </div>
    );
  }

  // ─── Add first job step ─────────────────────────────────────────

  if (state.step === 'addFirstJob') {
    return <AddFirstJobStep dispatch={dispatch} />;
  }

  // ─── Complete step ──────────────────────────────────────────────

  if (state.step === 'complete') {
    const summaryItems = getProfileSummaryItems(state.quickModeAnswers, state.aspirationAnswers);
    const nextTool = history ? getNextRecommendedTool(history, hasProfile, 'selfMapping') : null;

    return (
      <m.div {...fadeInUp} className="max-w-lg mx-auto py-16 px-4 text-center">
        <h2 className="font-display text-2xl font-bold text-foreground mb-2">{t('complete.title')}</h2>
        <p className="text-muted-foreground mb-8">{t('complete.subtitle')}</p>

        {summaryItems.length > 0 && (
          <section aria-labelledby="onboarding-summary-title" className="mb-8 text-left">
            <h3 id="onboarding-summary-title" className="mb-1 text-sm font-bold text-foreground">
              {t('complete.summaryTitle')}
            </h3>
            <dl className="divide-y divide-border text-sm">
              {summaryItems.map((item) => (
                <div key={item.id} className="flex justify-between gap-3 py-2">
                  <dt className="text-muted-foreground">{t(item.fieldKey)}</dt>
                  <dd className="text-foreground">{t(item.labelKey)}</dd>
                </div>
              ))}
            </dl>
          </section>
        )}

        {nextTool ? (
          <div className="flex flex-col items-center gap-3">
            <Button asChild size="lg">
              <Link href={nextTool.href}>
                {t('complete.nextTool', { tool: tJourney(nextTool.labelKey) })}
                <ArrowRight className="size-4" />
              </Link>
            </Button>
            <Button asChild variant="ghost" size="sm" className="text-muted-foreground">
              <Link href="/job-search">{t('complete.cta')}</Link>
            </Button>
          </div>
        ) : (
          <Button asChild size="lg">
            <Link href="/job-search">{t('complete.cta')}</Link>
          </Button>
        )}
      </m.div>
    );
  }

  // ─── Error step ─────────────────────────────────────────────────

  if (state.step === 'error') {
    return (
      <m.div {...fadeInUp} className="max-w-lg mx-auto py-16 px-4 text-center">
        <p className="text-destructive mb-4">{state.error}</p>
        <div className="flex flex-col items-center gap-2 sm:flex-row sm:justify-center">
          {/* A failed profile generation keeps every answer; only the generation reruns. */}
          {state.mode && Object.keys(state.aspirationAnswers).length > 0 && (
            <Button onClick={retryProfile}>{t('error.retryProfile')}</Button>
          )}
          <Button variant="outline" onClick={reset}>
            {t('error.retry')}
          </Button>
        </div>
      </m.div>
    );
  }

  // ─── Main flow (quick mode, interview, aspirations) ─────────────

  return (
    <div className="max-w-2xl mx-auto px-4 py-8 space-y-6">
      {/* Navigation: back within the current question set, skip the whole flow */}
      <div className="flex items-center justify-between min-h-8">
        {canGoBack ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => dispatch({ type: 'BACK' })}
            className="-ml-2 text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-4" />
            {t('back')}
          </Button>
        ) : (
          <span />
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={handleSkip}
          className="text-muted-foreground hover:text-foreground underline underline-offset-2 h-auto"
        >
          {t('skip')}
        </Button>
      </div>
      {skipError}

      {/* Header */}
      <m.div {...fadeInUp}>
        <h1 className="font-display text-2xl md:text-3xl font-extrabold text-foreground">
          {state.step === 'aspirations' ? t('aspirations.sectionTitle') : t('title')}
        </h1>
      </m.div>

      {/* Progress bar */}
      {showProgress && progressTotal > 0 && (
        <m.div {...fadeInUp}>
          <ProgressBar current={progressCurrent} total={progressTotal} />
          <p className="text-xs text-muted-foreground mt-1.5">
            {t('progress', { current: progressCurrent, total: progressTotal })}
          </p>
        </m.div>
      )}

      {/* Interview: conversation history */}
      {state.mode === 'interview' && <ConversationHistory responses={state.allResponses} />}

      {/* Current step with AnimatePresence */}
      <AnimatePresence mode="wait">
        {/* End of the questions: the one AI wait, with its real state */}
        {state.step === 'generatingProfile' && (
          <m.div key="loading-profile" variants={stepVariants} initial="initial" animate="animate" exit="exit">
            <ProfileGenerationProgress
              answered={progressTotal}
              status={profileJob.status}
              startedAt={profileJob.createdAt}
            />
          </m.div>
        )}

        {/* Interview follow-ups depend on the opening answer */}
        {state.step === 'generatingFollowUps' && (
          <m.div
            key="loading-follow-ups"
            variants={stepVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            className="flex flex-col items-center gap-4 py-12"
          >
            <LoadingSpinner />
            <p className="text-sm text-foreground">{t('loading.followUps')}</p>
          </m.div>
        )}

        {/* Quick mode questions */}
        {state.step === 'quickMode' && (
          <m.div
            key={`quick-${state.currentQuickIndex}`}
            variants={stepVariants}
            initial="initial"
            animate="animate"
            exit="exit"
          >
            {(() => {
              const q = QUICK_QUESTIONS[state.currentQuickIndex];
              if (!q) return null;

              const groupLabels = q.grouped
                ? Object.fromEntries(ROLE_GROUP_KEYS.map((g) => [g, t(`quickMode.role.groups.${g}`)]))
                : undefined;

              return (
                <OptionCardQuestion
                  question={t(q.questionKey)}
                  grouped={q.grouped}
                  groupLabels={groupLabels}
                  options={q.options.map((o) => ({
                    value: o.value,
                    label: t(o.labelKey),
                    group: o.group,
                  }))}
                  onSelect={(value) => handleQuickAnswer(q.id, value)}
                  selectedValue={state.quickModeAnswers[q.id]}
                />
              );
            })()}
          </m.div>
        )}

        {/* Interview: opening question */}
        {state.step === 'opening' && (
          <m.div key="opening" variants={stepVariants} initial="initial" animate="animate" exit="exit">
            <InterviewInput
              question={getOpeningQuestion(locale)}
              onSubmit={handleOpeningSubmit}
              submitLabel={t('submit.continue')}
              minChars={30}
            />
          </m.div>
        )}

        {/* Interview: follow-up questions */}
        {state.step === 'followUp' && currentFollowUpQuestion && (
          <m.div
            key={`followup-${state.currentFollowUpIndex}`}
            variants={stepVariants}
            initial="initial"
            animate="animate"
            exit="exit"
          >
            <InterviewInput
              question={currentFollowUpQuestion}
              onSubmit={handleFollowUpSubmit}
              submitLabel={
                state.currentFollowUpIndex >= state.followUpQuestions.length - 1
                  ? t('submit.finish')
                  : t('submit.continue')
              }
              minChars={30}
            />
          </m.div>
        )}

        {/* Aspirations questions */}
        {state.step === 'aspirations' && (
          <m.div
            key={`aspiration-${state.currentAspirationIndex}`}
            variants={stepVariants}
            initial="initial"
            animate="animate"
            exit="exit"
          >
            {(() => {
              const q = ASPIRATION_QUESTIONS[state.currentAspirationIndex];
              if (!q) return null;

              let options = q.options.map((o) => ({
                value: o.value,
                label: t(o.labelKey),
              }));

              // For targetRole, build from role list + "same as now"
              if (q.includeRoles) {
                const sameOption = {
                  value: 'same',
                  label: t('aspirations.targetRole.sameRole'),
                };
                const roleOptions = QUICK_QUESTIONS.find((qq) => qq.id === 'role')?.options ?? [];
                options = [
                  sameOption,
                  ...roleOptions.map((o) => ({
                    value: o.value,
                    label: t(o.labelKey),
                    group: o.group,
                  })),
                ];

                const groupLabels = Object.fromEntries(
                  ROLE_GROUP_KEYS.map((g) => [g, t(`quickMode.role.groups.${g}`)]),
                );

                return (
                  <OptionCardQuestion
                    question={t(q.questionKey)}
                    grouped
                    groupLabels={{ current: '', ...groupLabels }}
                    options={options.map((o) => ({
                      ...o,
                      group: o.value === 'same' ? 'current' : (o as { group?: string }).group,
                    }))}
                    onSelect={(value) => handleAspirationAnswer(q.id, value)}
                    selectedValue={state.aspirationAnswers[q.id]}
                  />
                );
              }

              return (
                <OptionCardQuestion
                  question={t(q.questionKey)}
                  options={options}
                  onSelect={(value) => handleAspirationAnswer(q.id, value)}
                  selectedValue={state.aspirationAnswers[q.id]}
                />
              );
            })()}
          </m.div>
        )}
      </AnimatePresence>

      {/* Auto-scroll anchor */}
      <div ref={bottomRef} />
    </div>
  );
}

export default function OnboardingPageClient() {
  return (
    <div className="contents ph-no-capture">
      <AuthGate>
        <OnboardingContent />
      </AuthGate>
    </div>
  );
}

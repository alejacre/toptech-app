'use client';

import { useCallback, useMemo, useState } from 'react';
import { useQuery } from 'convex/react';
import { useLocale, useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useRouter } from '@/i18n/navigation';
import { api } from '../../../../../../convex/_generated/api';
import type { Id } from '../../../../../../convex/_generated/dataModel';
import { PastSessions } from '@/components/shared/past-sessions';
import { ToolPage } from '@/components/tools/tool-page';
import { MockInterviewSample } from '@/components/auth/guest-preview-samples';
import { useToolPrefill } from '@/hooks/use-tool-prefill';
import { useAiJobLifecycle } from '@/hooks/use-ai-job-lifecycle';
import { useErrorReporter } from '@/hooks/use-error-reporter';
import { useVoiceInterviewCall, type CallResult, type VoiceCallConfig } from '@/hooks/use-voice-interview-call';
import { useLiveCoach } from '@/hooks/use-live-coach';
import { analytics } from '@/lib/analytics';
import { VoiceInterviewSetup } from '@/components/voice-interview/voice-interview-setup';
import { VoiceCallScreen } from '@/components/voice-interview/voice-call-screen';
import { CallEndScreen, type EndPhase } from '@/components/voice-interview/call-end-screen';
import { PendingReportCard } from '@/components/voice-interview/pending-report-card';
import { isAnalysableCall } from '@/components/voice-interview/lib/captions';
import {
  deriveSetupDefaults,
  isTrialSpent,
  withLinkedApplication,
} from '@/components/voice-interview/lib/setup-defaults';

type Phase = 'setup' | 'call' | 'end';

const ANALYZE_ENDPOINT = '/api/mock-interview/voice/analyze';

/**
 * Mock Interview: a real-time voice interview with Marina.
 * Setup → call → (analysis) → report at /mock-interview/[id].
 */
export default function MockInterviewPageClient() {
  const locale = useLocale();
  const t = useTranslations('tools.mockInterview');
  const router = useRouter();
  const reportError = useErrorReporter();
  const searchParams = useSearchParams();
  const jobAppId = searchParams.get('jobId') as Id<'jobApplications'> | null;

  const jobApp = useQuery(api.jobApplications.getById, jobAppId ? { id: jobAppId } : 'skip');
  const prefill = useToolPrefill();
  const quota = useQuery(api.voiceInterviews.getMyQuota);
  const recentSessions = useQuery(api.mockInterviews.getMyRecent);

  const listed = useQuery(api.voiceInterviews.getInterviewContext, jobAppId ? { jobApplicationId: jobAppId } : {});
  const context = useMemo(() => withLinkedApplication(listed, jobApp), [listed, jobApp]);
  // The candidatura in the URL, else the most recent active one.
  const defaultApplication = useMemo(() => {
    if (jobApp) return { _id: jobApp._id as string, company: jobApp.company, role: jobApp.role };
    const id = jobAppId ?? context?.defaultApplicationId ?? null;
    const entry = id ? context?.applications.find((item) => item.id === id) : undefined;
    return entry ? { _id: entry.id as string, company: entry.company, role: entry.role } : null;
  }, [jobApp, jobAppId, context]);
  const defaults = useMemo(
    () => deriveSetupDefaults({ locale, jobApplication: defaultApplication, prefill: prefill ?? null }),
    [locale, defaultApplication, prefill],
  );

  const [phase, setPhase] = useState<Phase>('setup');
  const [config, setConfig] = useState<VoiceCallConfig | null>(null);
  const [result, setResult] = useState<CallResult | null>(null);
  const [endPhase, setEndPhase] = useState<EndPhase>('saving');
  // A finished call without a report (left before its analysis started): offered on the setup screen.
  const pendingAnalysis = useQuery(api.voiceInterviews.getMyPendingAnalysis, phase === 'setup' ? {} : 'skip');

  // A reload while the feedback is being prepared keeps waiting for it here;
  // a run that finished while the page was closed does not redirect a later visit.
  const analysis = useAiJobLifecycle({
    type: 'mockInterviewVoice',
    resumeFinished: false,
    onComplete: ({ resultId }) => {
      if (!resultId) {
        setEndPhase('analysisFailed');
        return;
      }
      analytics.mockInterviewCompleted();
      router.push(`/mock-interview/${resultId}`);
    },
    onFail: () => setEndPhase('analysisFailed'),
  });
  const { follow: followAnalysis, clear: clearAnalysis } = analysis;

  const requestAnalysis = useCallback(
    async (sessionId: string) => {
      setEndPhase('preparing');
      try {
        const response = await fetch(ANALYZE_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId, locale }),
        });
        const body = (await response.json().catch(() => null)) as {
          success?: boolean;
          jobId?: string;
          resultId?: string;
          error?: string;
        } | null;
        if (body?.success && body.resultId) {
          analytics.mockInterviewCompleted();
          router.push(`/mock-interview/${body.resultId}`);
          return;
        }
        if (body?.success && body.jobId) {
          followAnalysis(body.jobId as Id<'aiJobs'>);
          return;
        }
        setEndPhase(body?.error === 'NO_ANSWERS' ? 'noAnswers' : 'analysisFailed');
      } catch (err) {
        reportError({ feature: 'mockInterview', errorType: 'api_error', error: err, phase: 'voice_analysis' });
        setEndPhase('analysisFailed');
      }
    },
    [locale, reportError, router, followAnalysis],
  );

  const handleEnded = useCallback(
    (ended: CallResult) => {
      setResult(ended);
      setPhase('end');
      if (!ended.sessionId || !isAnalysableCall(ended)) {
        setEndPhase('noAnswers');
        return;
      }
      if (!ended.saved) {
        setEndPhase('notSaved');
        return;
      }
      void requestAnalysis(ended.sessionId);
    },
    [requestAnalysis],
  );

  // Live feedback is decided on setup; in the call it only shows/hides the coach and pauses tips.
  const [coachVisible, setCoachVisible] = useState(true);
  const coach = useLiveCoach({ enabled: Boolean(config?.liveFeedback) && coachVisible });
  const { request: requestTip } = coach;
  const call = useVoiceInterviewCall({
    onEnded: handleEnded,
    onCandidateTurn: (turn) => void requestTip(turn),
  });

  const startCall = (next: VoiceCallConfig) => {
    setConfig(next);
    setResult(null);
    setPhase('call');
    clearAnalysis();
    coach.reset();
    setCoachVisible(true);
    // The start button sits at the bottom of a long form: open the call at the top.
    window.scrollTo({ top: 0 });
    void call.start(next);
  };

  const prepareMissingReport = (sessionId: string) => {
    setResult({ sessionId, transcript: [], reason: 'user', seconds: 0, textFallbackUsed: false, saved: true });
    setPhase('end');
    void requestAnalysis(sessionId);
  };

  const backToSetup = () => {
    call.cancel();
    setResult(null);
    setPhase('setup');
  };

  // A reload while the analysis was running: wait for it here, then open the report.
  const resumingAnalysis = phase === 'setup' && (analysis.status === 'pending' || analysis.status === 'processing');

  // Back from a call, the form keeps what the user chose.
  const setupDefaults = config
    ? {
        ...defaults,
        company: config.company,
        companyName: config.companyName ?? '',
        role: config.role,
        seniority: config.seniority ?? null,
        interviewType: config.interviewType,
        durationMinutes: config.durationMinutes,
        language: config.language,
        applicationId: config.jobApplicationId ?? null,
        cv: config.cv ?? null,
        liveFeedback: Boolean(config.liveFeedback),
      }
    : defaults;

  const callContent = config && (
    <VoiceCallScreen
      status={call.status}
      error={call.error}
      micIssue={call.micIssue}
      company={config.company}
      companyName={config.companyName}
      role={config.role}
      captions={call.captions}
      elapsedSeconds={call.elapsedSeconds}
      plannedSeconds={call.plannedSeconds}
      muted={call.muted}
      textOnly={call.textOnly}
      getLevel={call.getLevel}
      interviewerState={call.interviewerState}
      liveFeedback={Boolean(config.liveFeedback)}
      coachVisible={coachVisible}
      coachTips={coach.tips}
      onToggleCoach={() => {
        const next = !coachVisible;
        setCoachVisible(next);
        analytics.voiceInterviewLiveFeedbackToggled(next);
      }}
      onToggleMute={call.toggleMute}
      onEnd={() => call.end('user')}
      onCancel={backToSetup}
      onSendTyped={call.sendTyped}
      onRetry={() => void call.start(config)}
      onContinueInText={() => void call.start(config, { textOnly: true })}
      onBackToSetup={backToSetup}
    />
  );

  const endContent = (
    <CallEndScreen
      phase={resumingAnalysis ? 'preparing' : endPhase}
      transcript={result?.transcript ?? []}
      seconds={result?.seconds ?? 0}
      onRetryAnalysis={() => {
        if (result?.sessionId) void requestAnalysis(result.sessionId);
      }}
      onNewInterview={backToSetup}
      // A call whose end was not saved still holds its reservation until the server closes it.
      trial={result?.saved !== false && isTrialSpent(quota)}
    />
  );

  return (
    <ToolPage
      tool="mockInterview"
      subtitle={t('subtitle')}
      // The call and its end screen take the result area; the minutes are metered by the call itself.
      view={phase !== 'setup' || resumingAnalysis ? 'result' : 'form'}
      entitlementGated={false}
      preview={<MockInterviewSample />}
      banner={pendingAnalysis && <PendingReportCard pending={pendingAnalysis} onPrepare={prepareMissingReport} />}
      form={
        // The setup opens closed or open depending on the candidatura and shows the minutes left, so it waits for both.
        context === undefined || quota === undefined || (jobAppId && jobApp === undefined) ? (
          <div className="h-96 animate-pulse rounded-lg bg-muted" aria-hidden="true" />
        ) : (
          <VoiceInterviewSetup defaults={setupDefaults} quota={quota} context={context} onStart={startCall} />
        )
      }
      sessions={recentSessions?.length ? <PastSessions toolType="interview" sessions={recentSessions} /> : undefined}
      result={phase === 'call' ? callContent : endContent}
    />
  );
}

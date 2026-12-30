'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertTriangle, Keyboard, Lightbulb, Mic, MicOff, PhoneOff, Send, X } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Spinner } from '@/components/shared/spinner';
import { StickyBottomBar } from '@/components/shared/sticky-bottom-bar';
import { useFullScreenView } from '@/components/shared/floating-slots';
import { IconCircle } from '@/components/shared/icon-circle';
import { cn } from '@/lib/utils';
import type { CompanyType } from '@/lib/ai/prompts/mock-interview/types';
import type { CallStatus, InterviewerState, LevelSource, MicIssue } from '@/hooks/use-voice-interview-call';
import type { CoachTip } from '@/hooks/use-live-coach';
import { companyLabel } from '@/lib/voice-interview/companies';
import { COMPANY_ICONS } from './company-pill-selector';
import { MicLevelBar } from './audio-level';
import { VoiceOrb } from './voice-orb';
import { CallTimer } from './call-timer';
import { LiveCoachPanel } from './live-coach-panel';
import { LiveCaptions } from './live-captions';
import type { CaptionTurn } from './lib/captions';
import type { CallErrorCode } from './lib/call-protocol';
import { VOICE_TURN_MAX_CHARS } from '../../../convex/lib/voiceInterviewValidators';

export interface VoiceCallScreenProps {
  status: CallStatus;
  error: CallErrorCode | null;
  micIssue: MicIssue | null;
  company: CompanyType;
  companyName?: string;
  role: string;
  captions: CaptionTurn[];
  elapsedSeconds: number;
  plannedSeconds: number;
  muted: boolean;
  textOnly: boolean;
  interviewerState: InterviewerState;
  getLevel: (source: LevelSource) => number;
  /** The call started with live feedback: the coach control and panel exist. */
  liveFeedback: boolean;
  coachVisible: boolean;
  coachTips: CoachTip[];
  onToggleCoach: () => void;
  onToggleMute: () => void;
  onEnd: () => void;
  onCancel: () => void;
  /** Returns false when the answer could not be sent (call not live). */
  onSendTyped: (text: string) => boolean;
  onRetry: () => void;
  onContinueInText: () => void;
  onBackToSetup: () => void;
}

function CompanyMark({ company, size = 'sm' }: { company: CompanyType; size?: 'sm' | 'lg' }) {
  return (
    <span
      className={cn(
        'flex shrink-0 items-center justify-center [&_svg]:w-auto',
        size === 'lg' ? 'h-10 max-w-[70%] md:h-14 [&_svg]:h-full [&_svg]:max-w-full' : 'h-5 [&_svg]:h-5',
      )}
      aria-hidden="true"
    >
      {COMPANY_ICONS[company]}
    </span>
  );
}

/** Marina's state in words, from the call events: the orb shows it, this says it. */
function StateChip({ state, active }: { state: InterviewerState; active: boolean }) {
  const t = useTranslations('tools.mockInterview.call');
  const label =
    state === 'speaking' ? t('stateSpeaking') : state === 'thinking' ? t('stateThinking') : t('stateListening');
  return (
    <p aria-live="polite" className={cn('min-h-8 py-1 text-sm text-foreground', !active && 'invisible')}>
      {label}
    </p>
  );
}

function StatusPill({ status }: { status: CallStatus }) {
  const t = useTranslations('tools.mockInterview.call.status');
  const label =
    status === 'live'
      ? t('live')
      : status === 'reconnecting'
        ? t('reconnecting')
        : status === 'ending'
          ? t('ending')
          : t('connecting');
  return (
    // A div: the spinner renders a div, which is invalid inside <p>.
    <div role="status" className="flex items-center gap-2 text-sm font-bold text-foreground">
      {status === 'live' ? (
        <span className="size-2 rounded-full bg-success" aria-hidden="true" />
      ) : status === 'reconnecting' ? (
        <span className="size-2 rounded-full bg-warning" aria-hidden="true" />
      ) : (
        <Spinner size="sm" decorative />
      )}
      {label}
    </div>
  );
}

interface ControlButtonProps extends React.ComponentProps<typeof Button> {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  tone?: 'default' | 'active' | 'danger';
}

/** Round call control with its label underneath, like a phone's call screen. */
function ControlButton({ icon: Icon, label, tone = 'default', className, ...props }: ControlButtonProps) {
  return (
    <div className="flex min-w-16 flex-1 flex-col items-center gap-1.5 md:flex-none">
      <Button
        type="button"
        variant="ghost"
        size="icon-xl"
        className={cn(
          'rounded-full border [&_svg]:size-5',
          tone === 'danger'
            ? 'border-destructive bg-destructive text-destructive-foreground hover:bg-destructive/90 hover:text-destructive-foreground'
            : tone === 'active'
              ? 'border-foreground bg-foreground text-background hover:bg-foreground/90 hover:text-background'
              : 'border-border bg-card text-foreground hover:bg-secondary',
          className,
        )}
        {...props}
      >
        <Icon />
      </Button>
      <span className="text-xs text-foreground" aria-hidden="true">
        {label}
      </span>
    </div>
  );
}

/** Help when the microphone is blocked or missing, with the text alternative. */
function MicHelp({
  issue,
  onRetry,
  onContinueInText,
  onCancel,
}: {
  issue: MicIssue | null;
  onRetry: () => void;
  onContinueInText: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations('tools.mockInterview.call');
  const unavailable = issue === 'unavailable';
  return (
    <section
      aria-labelledby="voice-mic-help"
      className="mx-auto max-w-xl rounded-lg border border-border bg-card p-6 text-center md:p-10"
    >
      <IconCircle icon={MicOff} tone="neutral" size="md" className="mx-auto mb-4" />
      <h2 id="voice-mic-help" className="mb-2 font-display text-xl font-extrabold text-foreground text-balance">
        {unavailable ? t('micUnavailableTitle') : t('micDeniedTitle')}
      </h2>
      <p className="mb-6 text-sm text-muted-foreground text-pretty">
        {unavailable ? t('micUnavailableBody') : t('micDeniedBody')}
      </p>
      <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
        <Button size="lg" onClick={onRetry} className="gap-2">
          <Mic className="size-4" />
          {t('micRetry')}
        </Button>
        <Button variant="outline" size="lg" onClick={onContinueInText} className="gap-2">
          <Keyboard className="size-4" />
          {t('continueInText')}
        </Button>
      </div>
      <Button variant="ghost" onClick={onCancel} className="mt-3 min-h-11">
        {t('cancel')}
      </Button>
    </section>
  );
}

function CallFailed({
  error,
  onRetry,
  onBackToSetup,
}: {
  error: CallErrorCode | null;
  onRetry: () => void;
  onBackToSetup: () => void;
}) {
  const t = useTranslations('tools.mockInterview.call');
  const code = error ?? 'UNKNOWN';
  const noMinutes = code === 'NO_MINUTES';
  return (
    <section
      aria-labelledby="voice-call-failed"
      className="mx-auto max-w-xl rounded-lg border border-border bg-card p-6 text-center md:p-10"
    >
      <IconCircle icon={AlertTriangle} tone={noMinutes ? 'neutral' : 'danger'} size="md" className="mx-auto mb-4" />
      <h2 id="voice-call-failed" className="mb-2 font-display text-xl font-extrabold text-foreground text-balance">
        {t('failedTitle')}
      </h2>
      <p role="alert" className="mb-6 text-sm text-muted-foreground text-pretty">
        {t(`errors.${code}`)}
      </p>
      <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
        {noMinutes ? (
          <Button asChild size="lg">
            <Link href="/pricing">{t('seePlans')}</Link>
          </Button>
        ) : (
          <Button size="lg" onClick={onRetry}>
            {t('retry')}
          </Button>
        )}
        <Button variant="outline" size="lg" onClick={onBackToSetup}>
          {t('backToSetup')}
        </Button>
      </div>
    </section>
  );
}

function TypedAnswerForm({
  onSend,
  onClose,
  canClose,
  disabled,
}: {
  onSend: (text: string) => boolean;
  onClose: () => void;
  canClose: boolean;
  disabled: boolean;
}) {
  const t = useTranslations('tools.mockInterview.call');
  const [text, setText] = useState('');
  const fieldId = useId();

  const submit = () => {
    if (!text.trim() || disabled) return;
    if (onSend(text.slice(0, VOICE_TURN_MAX_CHARS))) setText('');
  };

  return (
    <form
      className="border-t border-border p-3 md:p-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <label htmlFor={fieldId} className="text-xs font-bold text-muted-foreground">
          {t('typeLabel')}
        </label>
        {canClose && (
          <Button type="button" variant="ghost" size="icon" onClick={onClose} aria-label={t('typeClose')}>
            <X className="size-4" />
          </Button>
        )}
      </div>
      <div className="flex items-end gap-2">
        <Textarea
          id={fieldId}
          value={text}
          rows={2}
          maxLength={VOICE_TURN_MAX_CHARS}
          placeholder={t('typePlaceholder')}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
          className="min-h-11 flex-1 resize-none"
          autoFocus
        />
        <Button type="submit" size="lg" disabled={disabled || !text.trim()} className="min-h-11 gap-2">
          <Send className="size-4" />
          <span className="max-sm:sr-only">{t('send')}</span>
        </Button>
      </div>
    </form>
  );
}

interface CallControlsProps {
  textOnly: boolean;
  muted: boolean;
  typingOpen: boolean;
  liveFeedback: boolean;
  coachVisible: boolean;
  connected: boolean;
  connecting: boolean;
  ending: boolean;
  onToggleMute: () => void;
  onToggleTyping: () => void;
  onToggleCoach: () => void;
  onCancel: () => void;
  onEnd: () => void;
}

function CallControls({
  textOnly,
  muted,
  typingOpen,
  liveFeedback,
  coachVisible,
  connected,
  connecting,
  ending,
  onToggleMute,
  onToggleTyping,
  onToggleCoach,
  onCancel,
  onEnd,
}: CallControlsProps) {
  const t = useTranslations('tools.mockInterview.call');
  return (
    <>
      {!textOnly && (
        <ControlButton
          icon={muted ? MicOff : Mic}
          label={muted ? t('unmute') : t('mute')}
          aria-label={muted ? t('unmute') : t('mute')}
          tone={muted ? 'active' : 'default'}
          aria-pressed={muted}
          onClick={onToggleMute}
          disabled={!connected}
        />
      )}
      {!textOnly && (
        <ControlButton
          icon={Keyboard}
          label={t('typeInstead')}
          aria-label={t('typeInsteadLabel')}
          aria-pressed={typingOpen}
          tone={typingOpen ? 'active' : 'default'}
          onClick={onToggleTyping}
          disabled={!connected}
        />
      )}
      {liveFeedback && (
        <ControlButton
          icon={Lightbulb}
          label={t('coachToggle')}
          aria-label={t('coachToggleLabel')}
          aria-pressed={coachVisible}
          tone={coachVisible ? 'active' : 'default'}
          onClick={onToggleCoach}
          disabled={!connected}
        />
      )}
      {connecting ? (
        <ControlButton icon={X} label={t('cancel')} aria-label={t('cancel')} onClick={onCancel} />
      ) : (
        <ControlButton
          icon={PhoneOff}
          label={t('endCall')}
          aria-label={t('endCallLabel')}
          tone="danger"
          onClick={onEnd}
          disabled={ending}
        />
      )}
    </>
  );
}

interface YouTileProps {
  muted: boolean;
  textOnly: boolean;
  connected: boolean;
  getLevel: (source: LevelSource) => number;
}

/** You, in the corner of the stage: your mic level, or why there is none. */
function YouTile({ muted, textOnly, connected, getLevel }: YouTileProps) {
  const t = useTranslations('tools.mockInterview.call');
  return (
    <div className="inline-flex items-center gap-3 rounded-lg border border-border bg-card px-3 py-1.5 md:absolute md:bottom-5 md:left-5 md:py-2">
      <span className="grid size-7 place-items-center rounded-full bg-secondary text-foreground">
        {muted || textOnly ? (
          <MicOff className="size-3.5" aria-hidden="true" />
        ) : (
          <Mic className="size-3.5" aria-hidden="true" />
        )}
      </span>
      <span className="text-left">
        <span className="block text-xs font-bold text-foreground">{t('you')}</span>
        {textOnly ? (
          <span className="block text-xs text-muted-foreground">{t('textModeShort')}</span>
        ) : muted ? (
          <span className="block text-xs text-muted-foreground">{t('muted')}</span>
        ) : (
          <>
            <span className="sr-only">{t('micLevel')}</span>
            <MicLevelBar read={() => getLevel('candidate')} active={connected} className="mt-1" />
          </>
        )}
      </span>
    </div>
  );
}

interface CallStageProps {
  company: CompanyType;
  displayCompany?: string;
  role: string;
  connected: boolean;
  interviewerState: InterviewerState;
  muted: boolean;
  textOnly: boolean;
  getLevel: (source: LevelSource) => number;
}

/** Marina: her voice as rings around the company's mark, her name and what she is doing. */
function CallStage({
  company,
  displayCompany,
  role,
  connected,
  interviewerState,
  muted,
  textOnly,
  getLevel,
}: CallStageProps) {
  const t = useTranslations('tools.mockInterview.call');
  return (
    <div className="relative flex flex-col items-center bg-secondary/60 px-4 pb-5 pt-4 text-center md:justify-center md:px-10 md:py-10">
      <VoiceOrb
        read={() => getLevel('interviewer')}
        active={connected}
        state={interviewerState}
        className="w-40 max-w-full md:w-80"
      >
        {company === 'general' ? (
          <span className="font-display text-4xl font-extrabold md:text-5xl" aria-hidden="true">
            {t('interviewerName').charAt(0)}
          </span>
        ) : (
          <CompanyMark company={company} size="lg" />
        )}
      </VoiceOrb>

      <h2
        id="voice-call-title"
        className="mt-1 font-display text-xl font-extrabold text-foreground md:mt-2 md:text-2xl"
      >
        {t('interviewerName')}
      </h2>
      <p className="mt-0.5 text-sm text-muted-foreground">
        {displayCompany ? t('interviewerAt', { company: displayCompany }) : t('interviewerGeneral')}
      </p>
      {role && <p className="mt-0.5 text-sm text-muted-foreground sm:hidden">{t('roleLine', { role })}</p>}

      <div className="mt-3 flex flex-wrap items-center justify-center gap-2 md:mt-4 md:contents">
        <div className="md:mt-4">
          <StateChip state={interviewerState} active={connected} />
        </div>

        <YouTile muted={muted} textOnly={textOnly} connected={connected} getLevel={getLevel} />
      </div>
    </div>
  );
}

/**
 * The live call, built like a calm video call: on the stage, Marina's voice
 * as rings around the company's mark, her state in words and your own mic
 * level; beside it, the conversation as it happens and, if you asked for it,
 * the coach. Controls sit in one centred bar.
 */
export function VoiceCallScreen(props: VoiceCallScreenProps) {
  const {
    status,
    error,
    micIssue,
    company,
    companyName,
    role,
    captions,
    elapsedSeconds,
    plannedSeconds,
    muted,
    textOnly,
    interviewerState,
    getLevel,
    liveFeedback,
    coachVisible,
    coachTips,
    onToggleCoach,
    onToggleMute,
    onEnd,
    onCancel,
    onSendTyped,
    onRetry,
    onContinueInText,
    onBackToSetup,
  } = props;
  const t = useTranslations('tools.mockInterview.call');
  const [typingOpen, setTypingOpen] = useState(false);
  // The call takes the whole phone screen: the tab bar steps aside until it ends.
  useFullScreenView();

  if (status === 'mic-denied') {
    return <MicHelp issue={micIssue} onRetry={onRetry} onContinueInText={onContinueInText} onCancel={onCancel} />;
  }
  if (status === 'failed') {
    return <CallFailed error={error} onRetry={onRetry} onBackToSetup={onBackToSetup} />;
  }

  const connected = status === 'live' || status === 'reconnecting';
  const connecting = status === 'connecting';
  const ending = status === 'ending';
  const displayCompany = companyLabel(company, companyName) ?? undefined;
  const showTyping = textOnly || typingOpen;
  const showCoach = liveFeedback && coachVisible;

  const controls = (
    <CallControls
      textOnly={textOnly}
      muted={muted}
      typingOpen={typingOpen}
      liveFeedback={liveFeedback}
      coachVisible={coachVisible}
      connected={connected}
      connecting={connecting}
      ending={ending}
      onToggleMute={onToggleMute}
      onToggleTyping={() => setTypingOpen((open) => !open)}
      onToggleCoach={onToggleCoach}
      onCancel={onCancel}
      onEnd={onEnd}
    />
  );

  return (
    <section aria-labelledby="voice-call-title" className="mx-auto max-w-6xl pb-32 md:pb-0">
      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 md:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <StatusPill status={status} />
            <span className="hidden h-4 w-px bg-border sm:block" aria-hidden="true" />
            <p className="hidden min-w-0 truncate text-sm text-muted-foreground sm:block">
              {role ? t('roleLine', { role }) : null}
            </p>
          </div>
          <CallTimer elapsedSeconds={elapsedSeconds} plannedSeconds={plannedSeconds} />
        </header>

        <div className="md:grid md:h-144 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
          <CallStage
            company={company}
            displayCompany={displayCompany}
            role={role}
            connected={connected}
            interviewerState={interviewerState}
            muted={muted}
            textOnly={textOnly}
            getLevel={getLevel}
          />

          {/* Conversation */}
          <div className="flex min-h-0 flex-col border-t border-border md:overflow-hidden md:border-l md:border-t-0">
            {status === 'reconnecting' && (
              <p className="flex items-center gap-2 border-b border-warning/30 bg-warning/10 px-4 py-2 text-xs text-foreground md:px-6">
                <AlertTriangle className="size-3.5 shrink-0 text-warning" aria-hidden="true" />
                {t('reconnectingNote')}
              </p>
            )}
            {textOnly && (
              <p className="border-b border-border px-4 py-2 text-xs text-muted-foreground md:px-6">
                {t('textModeNote')}
              </p>
            )}
            <h3 className="px-4 pt-4 text-xs font-bold text-muted-foreground md:px-6">{t('captionsTitle')}</h3>
            <LiveCaptions turns={captions} className="h-80 px-4 py-3 md:h-auto md:min-h-0 md:flex-1 md:px-6" />
            {showCoach && (
              <LiveCoachPanel
                tips={coachTips}
                variant="panel"
                className="hidden max-h-44 shrink-0 overflow-y-auto border-t border-border md:block"
              />
            )}
            {showTyping && (
              <TypedAnswerForm
                onSend={onSendTyped}
                onClose={() => setTypingOpen(false)}
                canClose={!textOnly}
                disabled={!connected}
              />
            )}
          </div>
        </div>

        <footer className="hidden justify-center gap-6 border-t border-border px-6 py-4 md:flex">{controls}</footer>
      </div>

      {showCoach && <LiveCoachPanel tips={coachTips} variant="card" className="mt-3 md:hidden" />}

      <StickyBottomBar>
        <div className="mx-auto flex max-w-sm justify-center gap-2">{controls}</div>
      </StickyBottomBar>
    </section>
  );
}

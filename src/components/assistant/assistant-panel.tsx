'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { AnimatePresence, m } from 'framer-motion';
import { useQuery } from 'convex/react';
import { useLocale, useTranslations } from 'next-intl';
import { BotMessageSquare, Check, Clock, Loader2, Send, X, RotateCcw, ChevronRight } from 'lucide-react';
import { Link, usePathname } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { useAiJob } from '@/hooks/use-ai-job';
import { applicationIdFromPath } from '@/lib/assistant/shared';
import { useOverlayTurn } from '@/lib/first-visit-overlays';
import {
  AssistantLauncherSlot,
  useOccupiedFloatingSlots,
  type OccupiedFloatingSlots,
} from '@/components/shared/floating-slots';
import { InHeaderActions, floatingVisibility, useHeaderActionsSlot } from '@/components/shared/header-actions';
import { cn } from '@/lib/utils';
import { resolveLocale } from '@/i18n/locales';
import { describePlaceholders } from '@/lib/assistant/contact-privacy';
import { AI_DISABLED_CODE } from '@/lib/ai/kill-switch';
import { buildSituation, type NextStep, type Situation } from '@/lib/assistant/next-steps';
import {
  ASSISTANT_CONTENT_LIMIT,
  ASSISTANT_HISTORY_LIMIT,
  formatToolResultMessage,
  type AssistantActionResult,
  type AssistantChoice,
  type AssistantFile,
  type AssistantProposal,
  type AssistantReply,
  type AssistantRunProposal,
  RESULT_PAGES,
} from '@/lib/assistant/shared';
import { useFollowLatest, useSheetBox } from './use-panel-viewport';
import { usePanelFocus } from './use-panel-focus';
import { saveBlob } from '@/lib/utils/save-blob';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';

/**
 * TOPTECH assistant: a right-hand panel (not a modal) opened from a floating
 * button on every authenticated page. Beta-gated by NEXT_PUBLIC_ASSISTANT_ENABLED
 * plus an admin/tester account; the routes re-check both.
 *
 * The conversation lives only in sessionStorage. Nothing that spends a credit
 * or changes data runs until the user clicks its button.
 */

/** Per user (`${key}:${userId}`), so a second account in the same tab never sees the first one's assistant. */
const STORAGE_KEY = 'toptech.assistant.v1';
/** Button states and background jobs, so a reload neither re-enables a run nor drops a job. */
const ACTIONS_KEY = 'toptech.assistant.v1.actions';
const storageKey = (key: string, userId: string) => `${key}:${userId}`;
/** Stands in for a reply with no text, so the model still sees a turn. */
const EMPTY_REPLY = '…';
/** Same curve as the history button and drawers: fast start, soft landing. */
const SMOOTH_EASE = [0.32, 0.72, 0, 1] as const;

type ActionState = 'confirming' | 'running' | 'done' | 'failed';

/**
 * Where the launcher sits: above the mobile sticky action bar when a page shows
 * it, so it never covers it.
 */
export function launcherPositionClass({ bottomBar }: OccupiedFloatingSlots): string {
  return `${bottomBar ? 'bottom-20' : 'bottom-4'} md:bottom-6`;
}

/** Phone tap targets are at least 44px; the desktop window keeps its compact controls. */
const TAP = 'min-h-11 sm:min-h-0';

/** Hand a file a tool returned (a Mi CV export) to the browser as a download. */
function downloadFile(file: AssistantFile): void {
  const bytes = Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0));
  saveBlob(new Blob([bytes], { type: file.mimeType }), file.filename);
}

/** A long tool (CV Roast…) running in the background, started from a button here. */
interface WatchedJob {
  /** Its button's key; null once the conversation that held the button was cleared. */
  key: string | null;
  label: string;
  tool: string;
  jobId: Id<'aiJobs'>;
}

/** Subscribes to one job's status and reports once when it settles, or when the job is gone. */
function JobWatcher({
  job,
  onSettled,
  onMissing,
}: {
  job: WatchedJob;
  onSettled: (job: WatchedJob, ok: boolean) => void;
  onMissing: (job: WatchedJob) => void;
}) {
  const status = useAiJob(job.jobId, {
    onComplete: () => onSettled(job, true),
    onFail: () => onSettled(job, false),
  });
  // The status query answered null: no such job for this user (e.g. restored from an old session).
  const missing = !status.isLoading && status.status === null;
  const onMissingRef = useRef(onMissing);
  useEffect(() => {
    onMissingRef.current = onMissing;
  });
  useEffect(() => {
    if (missing) onMissingRef.current(job);
  }, [missing, job]);
  return null;
}

type StatusTone = 'done' | 'started' | 'failed';

/** A failed or still-running action must not wear the green check of a finished one. */
function StatusIcon({ tone }: { tone: StatusTone | undefined }) {
  if (tone === 'failed') return <X className="size-3 shrink-0 text-destructive" />;
  if (tone === 'started') return <Clock className="size-3 shrink-0" />;
  return <Check className="size-3 shrink-0 text-success" />;
}

interface PanelMessage {
  role: 'user' | 'assistant';
  /** What the model sees on later turns. */
  content: string;
  /** Shown instead of `content` (action results carry raw JSON for the model). */
  display?: string;
  /** How a `display` status line reads: finished, still running, or failed. */
  tone?: StatusTone;
  proposals?: AssistantProposal[];
  /** A saved result to open, once a tool has finished. */
  link?: { href: string; label: string };
}

function loadMessages(userId: string): PanelMessage[] {
  try {
    const raw = sessionStorage.getItem(storageKey(STORAGE_KEY, userId));
    return raw ? (JSON.parse(raw) as PanelMessage[]) : [];
  } catch {
    return [];
  }
}

function saveMessages(userId: string, messages: PanelMessage[]): void {
  try {
    sessionStorage.setItem(storageKey(STORAGE_KEY, userId), JSON.stringify(messages.slice(-ASSISTANT_HISTORY_LIMIT)));
  } catch {
    // Storage full or disabled: the conversation just won't survive a reload.
  }
}

interface StoredActions {
  actionStates: Record<string, ActionState>;
  watching: WatchedJob[];
}

const isMessageKey = (key: string) => /^\d+-/.test(key);

/**
 * Proposal keys are `${messageIndex}-${proposalId}`. Storage keeps only the
 * last ASSISTANT_HISTORY_LIMIT messages, so their keys shift with them; situation step
 * ids (`applied-…`) do not start with an index and stay as they are.
 */
function shiftKey(key: string, dropped: number): string | null {
  const match = /^(\d+)-(.+)$/.exec(key);
  if (!match || dropped === 0) return key;
  const index = Number(match[1]) - dropped;
  return index >= 0 ? `${index}-${match[2]}` : null;
}

/** Storage holds only finished states; a watched job's button is running again until the job settles. */
function loadActions(userId: string): StoredActions {
  try {
    const raw = sessionStorage.getItem(storageKey(ACTIONS_KEY, userId));
    const stored = raw ? (JSON.parse(raw) as Partial<StoredActions>) : {};
    const watching = stored.watching ?? [];
    const actionStates: Record<string, ActionState> = { ...stored.actionStates };
    for (const job of watching) if (job.key !== null) actionStates[job.key] = 'running';
    return { actionStates, watching };
  } catch {
    return { actionStates: {}, watching: [] };
  }
}

function saveActions(userId: string, messageCount: number, { actionStates, watching }: StoredActions): void {
  const dropped = Math.max(0, messageCount - ASSISTANT_HISTORY_LIMIT);
  const watched = new Set(watching.map((job) => job.key));
  const states: Record<string, ActionState> = {};
  for (const [key, value] of Object.entries(actionStates)) {
    // A confirmation is not kept. A run that is not a watched job was cut off
    // by the reload, its outcome unknown: it comes back as failed (retry).
    const finished = value === 'running' ? (watched.has(key) ? null : 'failed') : value === 'confirming' ? null : value;
    const shifted = shiftKey(key, dropped);
    if (finished && shifted !== null) states[shifted] = finished;
  }
  // A watched job outlives its button scrolling out of the stored history.
  const jobs = watching.map((job) => ({ ...job, key: job.key && (shiftKey(job.key, dropped) ?? job.key) }));
  try {
    sessionStorage.setItem(storageKey(ACTIONS_KEY, userId), JSON.stringify({ actionStates: states, watching: jobs }));
  } catch {
    // Storage full or disabled: the buttons just won't survive a reload.
  }
}

class HttpError extends Error {
  readonly status: number;
  /** The route's machine `code`, when its error body carried one (e.g. AI_DISABLED). */
  readonly code: string | undefined;
  constructor(status: number, code?: string) {
    super(`HTTP ${status}`);
    this.status = status;
    this.code = code;
  }
}

/**
 * A failed turn: retryable, the hourly assistant limit, or the AI kill switch
 * (retrying now would fail again in both).
 */
type TurnError = 'failed' | 'limit' | 'paused';

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { code?: unknown } | null;
    throw new HttpError(res.status, typeof body?.code === 'string' ? body.code : undefined);
  }
  return (await res.json()) as T;
}

function turnError(error: unknown): TurnError {
  if (!(error instanceof HttpError)) return 'failed';
  if (error.code === AI_DISABLED_CODE) return 'paused';
  return error.status === 429 ? 'limit' : 'failed';
}

/** The panel itself; load it through `AssistantLauncher`, which gates and lazy-loads it. */
export function AssistantPanel({ userId }: { userId: string }) {
  // useSearchParams needs a Suspense boundary on statically rendered pages.
  return (
    <Suspense fallback={null}>
      <AssistantPanelContent userId={userId} />
    </Suspense>
  );
}

function AssistantPanelContent({ userId }: { userId: string }) {
  const t = useTranslations('shell.assistant');
  const locale = useLocale();
  const pathname = usePathname();
  // An application is in context from `?jobId=` on a tool page or from its "Modo candidatura" page.
  const jobId = useSearchParams().get('jobId') ?? applicationIdFromPath(pathname);

  const tourOpen = !useOverlayTurn('assistant');
  const floating = useOccupiedFloatingSlots();
  const inHeader = useHeaderActionsSlot() !== null;
  // `isOpen` drives the animation; `openedAt` stays set until the exit finishes so the content doesn't blank mid-close.
  const [isOpen, setIsOpen] = useState(false);
  const [openedAt, setOpenedAt] = useState<number | null>(null);
  // Client-only (the launcher loads the panel with ssr: false), so storage is readable here.
  const [messages, setMessages] = useState<PanelMessage[]>(() => loadMessages(userId));
  const [draft, setDraft] = useState('');
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState<TurnError | null>(null);
  const [stored] = useState(() => loadActions(userId));
  const [actionStates, setActionStates] = useState<Record<string, ActionState>>(stored.actionStates);
  const [watching, setWatching] = useState<WatchedJob[]>(stored.watching);
  /** Counts the clears, so an answer to a cleared conversation is told from one to the current. */
  const conversationRef = useRef(0);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const headerLauncherRef = useRef<HTMLButtonElement>(null);
  const sheet = useSheetBox(isOpen && !tourOpen);
  const focus = usePanelFocus({ isOpen, panelRef, inputRef, launcherRefs: [headerLauncherRef, launcherRef] });

  const state = useQuery(api.assistant.getMyState, openedAt !== null ? {} : 'skip');
  const situation = state && openedAt !== null ? buildSituation(state, { pathname, jobId }, openedAt) : null;
  // Re-run once the situation card has loaded: it pushes the conversation down.
  useFollowLatest(listRef, `${isOpen}-${state === undefined}-${messages.length}-${thinking}-${error}`);

  useEffect(() => {
    saveActions(userId, messages.length, { actionStates, watching });
  }, [userId, messages.length, actionStates, watching]);

  function updateMessages(next: PanelMessage[]): void {
    setMessages(next);
    saveMessages(userId, next);
  }

  /** Append from an async callback without dropping messages added meanwhile. */
  function appendMessage(message: PanelMessage): void {
    setMessages((prev) => {
      const next = [...prev, message];
      saveMessages(userId, next);
      return next;
    });
  }

  function open(): void {
    setOpenedAt(Date.now());
    setIsOpen(true);
  }

  function close(): void {
    focus.onClose();
    setIsOpen(false);
  }

  /**
   * Clear the conversation. A reply still in flight is dropped with it. A job or
   * action already pressed goes on and still reports its outcome (settling a job
   * saves its result), but lets go of its button: message keys start over, so
   * the same key will name another one.
   */
  function reset(): void {
    conversationRef.current++;
    updateMessages([]);
    setActionStates({});
    setWatching((list) => list.map((job) => ({ ...job, key: null })));
    setThinking(false);
    setError(null);
  }

  /** The button `key` named in `conversation`, or null when a clear has retired it. */
  function currentKey(key: string | null, conversation: number): string | null {
    return key !== null && isMessageKey(key) && conversation !== conversationRef.current ? null : key;
  }

  function setActionState(key: string | null, state: ActionState): void {
    if (key !== null) setActionStates((s) => ({ ...s, [key]: state }));
  }

  async function send(): Promise<void> {
    const text = draft.trim();
    if (!text || thinking) return;
    const next: PanelMessage[] = [...messages, { role: 'user', content: text.slice(0, ASSISTANT_CONTENT_LIMIT) }];
    updateMessages(next);
    setDraft('');
    inputRef.current?.style.removeProperty('height');
    await ask(next);
  }

  /** Ask again with the conversation as it is (its last message is the unanswered question). */
  function retry(): void {
    if (!thinking && messages.at(-1)?.role === 'user') void ask(messages);
  }

  async function ask(next: PanelMessage[]): Promise<void> {
    const conversation = conversationRef.current;
    setThinking(true);
    setError(null);
    try {
      const reply = await postJson<AssistantReply>('/api/assistant', {
        messages: next
          .slice(-ASSISTANT_HISTORY_LIMIT)
          .map((m) => ({ role: m.role, content: m.content.slice(0, ASSISTANT_CONTENT_LIMIT) })),
        locale: resolveLocale(locale),
        page: { pathname, ...(jobId && { jobId }) },
      });
      if (conversation !== conversationRef.current) return;
      appendMessage({ role: 'assistant', content: reply.reply || EMPTY_REPLY, proposals: reply.proposals });
    } catch (e) {
      if (conversation === conversationRef.current) setError(turnError(e));
    } finally {
      if (conversation === conversationRef.current) setThinking(false);
    }
  }

  function resultLink(tool: string, meta: AssistantActionResult['meta']): PanelMessage['link'] {
    const base = RESULT_PAGES[tool];
    const id = meta?.id ?? meta?.documentId;
    return base && id ? { href: `${base}/${id}`, label: t('actions.viewResult') } : undefined;
  }

  /** Follow-ups a result offers (Mi CV rewrites to apply), as buttons in the conversation. */
  function choiceProposals(choices: AssistantChoice[] | undefined): AssistantRunProposal[] | undefined {
    if (!choices?.length) return undefined;
    return choices.map((choice, i) => ({
      id: `c${i + 1}`,
      kind: 'run_tool',
      label: t('actions.apply'),
      tool: choice.tool,
      input: choice.input,
      preview: choice.preview,
    }));
  }

  /**
   * A background job settled (watched live through Convex, no polling): finalize it once
   * through get_ai_job_result, as the MCP does, then offer its result page.
   */
  async function settleJob(job: WatchedJob, ok: boolean): Promise<void> {
    const conversation = conversationRef.current;
    setWatching((list) => list.filter((w) => w.jobId !== job.jobId));
    let text = '';
    let finished: AssistantActionResult | undefined;
    if (ok) {
      try {
        finished = await postJson<AssistantActionResult>('/api/assistant/action', {
          tool: 'get_ai_job_result',
          input: { jobId: job.jobId },
        });
        text = finished.text;
        ok = finished.ok;
      } catch {
        ok = false;
      }
    }
    setActionState(currentKey(job.key, conversation), ok ? 'done' : 'failed');
    appendMessage({
      role: 'assistant',
      content: formatToolResultMessage(ok ? 'Job completed' : 'Job failed', job.label, job.tool, text),
      display: `${ok ? t('actions.done') : t('actions.failed')}: ${job.label}`,
      tone: ok ? 'done' : 'failed',
      link: ok ? resultLink(job.tool, finished?.meta) : undefined,
      proposals: ok ? choiceProposals(finished?.choices) : undefined,
    });
  }

  async function runAction(
    key: string,
    label: string,
    tool: string,
    input: Record<string, unknown>,
    options: { destructive?: boolean } = {},
  ): Promise<void> {
    const conversation = conversationRef.current;
    const current = actionStates[key];
    if (current === 'running' || current === 'done') return;
    // Irreversible actions take a second click, like the confirmation dialog in the app.
    if (options.destructive && current !== 'confirming') {
      setActionState(key, 'confirming');
      return;
    }
    setActionState(key, 'running');
    try {
      const result = await postJson<AssistantActionResult>('/api/assistant/action', { tool, input });
      const meta = result.ok ? result.meta : undefined;
      const jobId = meta?.nextTool === 'get_ai_job_result' && meta.jobId ? meta.jobId : null;
      if (result.ok && result.file) downloadFile(result.file);
      // The result goes into the history so the model can follow up.
      appendMessage({
        role: 'assistant',
        content: formatToolResultMessage(
          result.ok ? (jobId ? 'Action started' : 'Action completed') : 'Action failed',
          label,
          tool,
          result.text,
        ),
        display: `${result.ok ? (jobId ? t('actions.started') : t('actions.done')) : t('actions.failed')}: ${label}`,
        tone: result.ok ? (jobId ? 'started' : 'done') : 'failed',
        link: result.ok && !jobId ? resultLink(tool, meta) : undefined,
        proposals: result.ok ? choiceProposals(result.choices) : undefined,
      });
      if (jobId) {
        setWatching((list) => [
          ...list,
          { key: currentKey(key, conversation), label, tool, jobId: jobId as Id<'aiJobs'> },
        ]);
        return;
      }
      setActionState(currentKey(key, conversation), result.ok ? 'done' : 'failed');
    } catch {
      setActionState(currentKey(key, conversation), 'failed');
    }
  }

  /** A restored job the server no longer knows: stop watching it and let its button retry. */
  function dropJob(job: WatchedJob): void {
    setWatching((list) => list.filter((w) => w.jobId !== job.jobId));
    setActionState(job.key, 'failed');
  }

  const watchers = watching.map((job) => (
    <JobWatcher key={job.jobId} job={job} onSettled={settleJob} onMissing={dropJob} />
  ));

  // The tour highlights things this window would cover, so it steps aside while a tour runs.
  if (tourOpen) return <>{watchers}</>;

  return (
    <>
      {watchers}
      {/* Held while the panel is open too, so the page does not jump when it opens. */}
      <AssistantLauncherSlot />
      <AnimatePresence>
        {!isOpen && (
          <m.div
            key="assistant-launcher"
            initial={{ opacity: 0, scale: 0.85, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.85, y: 8 }}
            transition={{ duration: 0.3, ease: SMOOTH_EASE }}
            // The safe-area margin keeps it clear of the home indicator and of a sticky bar that grows by that inset.
            className={cn(
              'fixed right-4 z-40 mb-[env(safe-area-inset-bottom)] md:right-6',
              launcherPositionClass(floating),
              floatingVisibility(inHeader),
            )}
          >
            <Button
              ref={launcherRef}
              onClick={open}
              aria-label={t('open')}
              title={t('open')}
              size="icon-xl"
              className="rounded-full shadow-lg [&_svg]:size-5"
            >
              <BotMessageSquare className="size-5" />
            </Button>
          </m.div>
        )}
      </AnimatePresence>

      {/* Below lg the launcher lives in the mobile top bar, so it never covers the page. */}
      <InHeaderActions>
        <Button
          ref={headerLauncherRef}
          variant="ghost"
          size="icon-lg"
          onClick={isOpen ? close : open}
          aria-label={t('open')}
          aria-expanded={isOpen}
          title={t('open')}
          className="order-2 text-accent-link [&_svg]:size-5"
        >
          <BotMessageSquare className="size-5" />
        </Button>
      </InHeaderActions>

      <AnimatePresence onExitComplete={() => setOpenedAt(null)}>
        {isOpen && (
          <m.aside
            key="assistant-window"
            initial={{ opacity: 0, y: 16, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.97 }}
            transition={{ duration: 0.3, ease: SMOOTH_EASE }}
            // Phones get a full-screen sheet sized to what the keyboard leaves visible; wider screens a corner window.
            style={{ transformOrigin: 'bottom right', ...(sheet && { top: sheet.top, height: sheet.height }) }}
            ref={panelRef}
            tabIndex={-1}
            aria-label={t('title')}
            onKeyDown={(e) => {
              if (e.key === 'Escape') close();
            }}
            className="outline-none fixed inset-x-0 top-0 z-50 flex h-dvh flex-col overflow-hidden bg-card sm:inset-x-auto sm:right-6 sm:bottom-6 sm:top-auto sm:h-[min(640px,calc(100vh-6rem))] sm:w-[400px] sm:rounded-xl sm:border sm:border-border sm:shadow-lg"
          >
            <header className="flex shrink-0 items-center gap-3 border-b border-border px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] sm:pt-3">
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-bold text-foreground">
                  {t('title')}
                  <span className="ml-2 rounded-full bg-accent/15 px-1.5 py-0.5 text-2xs font-bold text-accent-link">
                    {t('beta')}
                  </span>
                </h2>
                <p className="text-2xs text-muted-foreground">{t('privacy')}</p>
              </div>
              {messages.length > 0 && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={reset}
                  aria-label={t('clear')}
                  title={t('clear')}
                  className="text-muted-foreground"
                >
                  <RotateCcw className="size-4" />
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={close}
                aria-label={t('close')}
                className="text-muted-foreground"
              >
                <X className="size-4" />
              </Button>
            </header>

            <div ref={listRef} className="flex-1 space-y-3 overflow-y-auto overscroll-contain bg-background px-4 py-4">
              <SituationCard
                situation={situation}
                loading={state === undefined}
                actionStates={actionStates}
                onRun={(step) => {
                  if (step.action.kind === 'run_tool') {
                    void runAction(step.id, t('actions.markApplied'), step.action.tool, step.action.input);
                  }
                }}
              />

              {messages.map((message, i) => (
                <m.div
                  key={i}
                  data-latest={i === messages.length - 1 ? '' : undefined}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, ease: 'easeOut' }}
                  className={cn('flex flex-col gap-2', message.role === 'user' && 'items-end')}
                >
                  {/* A reply that is only buttons has no text to show: no empty "…" bubble above them. */}
                  {!(message.content === EMPTY_REPLY && message.proposals?.length) && (
                    <p
                      className={cn(
                        'max-w-[90%] whitespace-pre-wrap rounded-xl px-3 py-2 text-sm',
                        message.role === 'user'
                          ? 'rounded-br-md bg-accent text-accent-foreground'
                          : message.display
                            ? 'flex items-center gap-1.5 bg-transparent px-0 py-0 text-xs text-muted-foreground'
                            : 'rounded-bl-md border border-border bg-card text-foreground',
                      )}
                    >
                      {message.display && <StatusIcon tone={message.tone} />}
                      {message.display ??
                        (message.role === 'assistant'
                          ? describePlaceholders(message.content, t('hiddenContact'))
                          : message.content)}
                    </p>
                  )}
                  {message.link && (
                    <Link
                      href={message.link.href}
                      className={cn(
                        'flex w-full items-center justify-between rounded-lg border border-accent/30 px-3 py-2 text-sm font-bold text-accent-link hover:bg-accent/5',
                        TAP,
                      )}
                    >
                      {message.link.label}
                      <ChevronRight className="size-4" />
                    </Link>
                  )}
                  {message.proposals?.map((proposal) => (
                    <ProposalCard
                      key={`${i}-${proposal.id}`}
                      proposal={proposal}
                      state={actionStates[`${i}-${proposal.id}`]}
                      onRun={() =>
                        proposal.kind === 'run_tool' &&
                        void runAction(`${i}-${proposal.id}`, proposal.label, proposal.tool, proposal.input, {
                          destructive: proposal.destructive,
                        })
                      }
                    />
                  ))}
                </m.div>
              ))}

              {thinking && (
                <p className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Loader2 className="size-3 animate-spin" />
                  {t('thinking')}
                </p>
              )}
              {error && (
                <div
                  role="alert"
                  className="flex items-center justify-between gap-2 rounded-lg border border-destructive/30 px-3 py-2"
                >
                  <p className="text-xs text-destructive">{t(error === 'failed' ? 'error' : error)}</p>
                  {error === 'failed' && messages.at(-1)?.role === 'user' && (
                    <Button variant="outline" size="sm" onClick={retry} className="flex-shrink-0">
                      <RotateCcw className="size-3" />
                      {t('actions.retry')}
                    </Button>
                  )}
                </div>
              )}
            </div>

            <form
              className="flex shrink-0 items-end gap-2 border-t border-border bg-card px-3 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:pb-3"
              onSubmit={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              <textarea
                ref={inputRef}
                aria-label={t('input.placeholder')}
                placeholder={t('input.placeholder')}
                value={draft}
                maxLength={ASSISTANT_CONTENT_LIMIT}
                rows={1}
                onChange={(e) => {
                  setDraft(e.target.value);
                  // Grow with the text up to max-h-32, then scroll inside.
                  e.target.style.height = 'auto';
                  e.target.style.height = `${e.target.scrollHeight}px`;
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void send();
                  }
                }}
                className="max-h-32 min-h-11 flex-1 resize-none rounded-lg border border-input bg-background px-3 py-2.5 text-base placeholder:truncate focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-10 sm:py-2 sm:text-sm"
              />
              <Button
                type="submit"
                size="icon"
                disabled={thinking || !draft.trim()}
                aria-label={t('input.send')}
                className="shrink-0"
              >
                <Send className="size-4" />
              </Button>
            </form>
          </m.aside>
        )}
      </AnimatePresence>
    </>
  );
}

function SituationCard({
  situation,
  loading,
  actionStates,
  onRun,
}: {
  situation: Situation | null;
  loading: boolean;
  actionStates: Record<string, ActionState>;
  onRun: (step: NextStep) => void;
}) {
  const t = useTranslations('shell.assistant');
  const tJourney = useTranslations('dashboard.journey');
  const tJob = useTranslations('tools.jobTracker');

  if (loading || !situation) {
    return (
      <div className="rounded-lg border border-border p-3">
        <Loader2 className="size-4 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const { here, steps } = situation;
  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-3">
      {here.kind === 'job' && (
        <div>
          <p className="text-sm font-bold text-foreground">{here.company}</p>
          <p className="text-xs text-foreground">{here.role}</p>
          <p className="flex gap-3 text-xs text-muted-foreground">
            <span>{tJob(`status.${here.status}`)}</span>
            {here.referral && <span>{tJob('badges.referral')}</span>}
          </p>
        </div>
      )}

      <div>
        <h3 className="mb-1.5 text-sm font-bold text-foreground">{t('next.title')}</h3>
        {steps.length === 0 ? (
          <p className="text-xs text-muted-foreground">{t('next.none')}</p>
        ) : (
          <ul className="space-y-1.5">
            {steps.map((step) => {
              const text = t(`next.${step.messageKey}`, {
                ...step.params,
                tool: step.tool ? tJourney(step.tool) : '',
                date: new Date(Number(step.params.date ?? 0)),
              });
              return (
                <li key={step.id} className="flex items-center gap-2 text-sm text-foreground">
                  <span className="flex-1">{text}</span>
                  {step.action.kind === 'open_page' ? (
                    <Link
                      href={step.action.href}
                      // 44px tall to tap on phones, without spreading the list: the extra height overlaps the gaps.
                      className={cn(
                        'flex items-center gap-0.5 text-xs font-bold text-accent-link hover:underline',
                        TAP,
                        '-my-2 sm:my-0',
                      )}
                    >
                      {t('actions.open')}
                      <ChevronRight className="size-3" />
                    </Link>
                  ) : (
                    <ActionButton
                      label={t('actions.markApplied')}
                      state={actionStates[step.id]}
                      onClick={() => onRun(step)}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}

function ProposalCard({
  proposal,
  state,
  onRun,
}: {
  proposal: AssistantProposal;
  state: ActionState | undefined;
  onRun: () => void;
}) {
  const t = useTranslations('shell.assistant');
  if (proposal.kind === 'open_page') {
    return (
      <Link
        href={proposal.href}
        className={cn(
          'flex w-full items-center justify-between rounded-lg border border-accent/30 px-3 py-2 text-sm font-bold text-accent-link hover:bg-accent/5',
          TAP,
        )}
      >
        {describePlaceholders(proposal.label, t('hiddenContact'))}
        <ChevronRight className="size-4" />
      </Link>
    );
  }
  return (
    <div
      className={cn(
        'flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2',
        proposal.destructive ? 'border-destructive/30' : 'border-accent/30',
      )}
    >
      <div className="min-w-0">
        <p className="text-sm font-bold text-foreground">{describePlaceholders(proposal.label, t('hiddenContact'))}</p>
        {proposal.preview && (
          <p className="line-clamp-3 whitespace-pre-wrap text-xs text-muted-foreground">
            {describePlaceholders(proposal.preview, t('hiddenContact'))}
          </p>
        )}
        {proposal.costsCredit && <p className="text-2xs text-muted-foreground">{t('actions.costNote')}</p>}
        {proposal.destructive && <p className="text-2xs text-destructive">{t('actions.irreversible')}</p>}
      </div>
      <ActionButton
        label={state === 'confirming' ? t('actions.confirm') : t('actions.run')}
        state={state}
        onClick={onRun}
      />
    </div>
  );
}

function ActionButton({
  label,
  state,
  onClick,
}: {
  label: string;
  state: ActionState | undefined;
  onClick: () => void;
}) {
  const t = useTranslations('shell.assistant');
  if (state === 'done') {
    return (
      <span className="flex items-center gap-1 text-xs font-bold text-success">
        <Check className="size-3" />
        {t('actions.done')}
      </span>
    );
  }
  return (
    // Outline: the composer's send button is the panel's one filled action.
    <Button variant="outline" size="sm" onClick={onClick} disabled={state === 'running'} className="flex-shrink-0">
      {state === 'running' ? (
        <>
          <Loader2 className="size-3 animate-spin" />
          {t('actions.running')}
        </>
      ) : state === 'failed' ? (
        t('actions.retry')
      ) : (
        label
      )}
    </Button>
  );
}

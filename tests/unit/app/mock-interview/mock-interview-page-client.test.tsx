import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import type { CallResult } from '@/hooks/use-voice-interview-call';

const { push, lifecycle, callHook, clear, follow, queries, search } = vi.hoisted(() => ({
  search: { current: '' },
  queries: { pending: null as unknown, quota: null as unknown, context: null as unknown },
  push: vi.fn(),
  clear: vi.fn(),
  follow: vi.fn(),
  lifecycle: {
    options: null as null | {
      onComplete: (completion: { resultId?: string }) => void;
      onFail?: () => void;
      resumeFinished?: boolean;
    },
  },
  callHook: { onEnded: null as null | ((result: CallResult) => void) },
}));

vi.mock('convex/react', () => ({
  useQuery: (ref: unknown, args: unknown) =>
    ref === 'getMyPendingAnalysis' && args !== 'skip'
      ? queries.pending
      : ref === 'getMyQuota'
        ? queries.quota
        : ref === 'getInterviewContext'
          ? queries.context
          : undefined,
  useMutation: () => vi.fn(),
}));
vi.mock('../../../../convex/_generated/api', () => ({
  api: {
    jobApplications: { getById: 'getById' },
    voiceInterviews: {
      getMyQuota: 'getMyQuota',
      getMyPendingAnalysis: 'getMyPendingAnalysis',
      getInterviewContext: 'getInterviewContext',
    },
    mockInterviews: { getMyRecent: 'getMyRecent' },
  },
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(search.current) }));
vi.mock('@/i18n/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('@/hooks/use-tool-prefill', () => ({ useToolPrefill: () => undefined }));
vi.mock('@/hooks/use-error-reporter', () => ({ useErrorReporter: () => vi.fn() }));
vi.mock('@/lib/analytics', () => ({ analytics: { mockInterviewCompleted: vi.fn() } }));
vi.mock('@/hooks/use-ai-job-lifecycle', () => ({
  useAiJobLifecycle: (options: typeof lifecycle.options) => {
    lifecycle.options = options;
    return { follow, clear, jobId: null, status: null };
  },
}));
vi.mock('@/hooks/use-voice-interview-call', () => ({
  useVoiceInterviewCall: ({ onEnded }: { onEnded: (result: CallResult) => void }) => {
    callHook.onEnded = onEnded;
    return { status: 'idle', start: vi.fn(), cancel: vi.fn(), end: vi.fn() };
  },
}));
vi.mock('@/components/shared/feature-page-shell', () => ({
  FeaturePageShell: ({ hasResult, formContent, resultContent }: Record<string, React.ReactNode>) => (
    <div>{hasResult ? resultContent : formContent}</div>
  ),
}));
vi.mock('@/components/auth/auth-gate', () => ({
  AuthGate: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@/components/voice-interview/voice-interview-setup', () => ({ VoiceInterviewSetup: () => <p>setup</p> }));
vi.mock('@/components/voice-interview/call-end-screen', () => ({
  CallEndScreen: ({ phase, trial }: { phase: string; trial?: boolean }) => (
    <p>
      end:{phase}
      {trial && ':trial'}
    </p>
  ),
}));

import MockInterviewPageClient from '@/app/[locale]/(app)/mock-interview/_components/mock-interview-page-client';

const ended = (overrides: Partial<CallResult> = {}): CallResult => ({
  sessionId: 's1',
  transcript: [
    { speaker: 'interviewer', text: 'Hola' },
    { speaker: 'candidate', text: 'Hola, soy PM' },
  ],
  reason: 'interviewer',
  seconds: 300,
  textFallbackUsed: false,
  saved: true,
  ...overrides,
});

const fetchMock = vi.fn();

beforeEach(() => {
  queries.pending = null;
  queries.quota = null;
  queries.context = null;
  search.current = '';
  push.mockClear();
  clear.mockClear();
  follow.mockClear();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

describe('MockInterviewPageClient', () => {
  it.each(['context', 'quota'] as const)(
    'waits for the %s before showing the setup, so it never changes by itself',
    (query) => {
      queries[query] = undefined;
      render(<MockInterviewPageClient />);
      expect(screen.queryByText('setup')).toBeNull();
    },
  );

  it('waits for the candidatura of the link', () => {
    search.current = 'jobId=j1';
    render(<MockInterviewPageClient />);
    expect(screen.queryByText('setup')).toBeNull();
  });

  // A run that finished while the page was closed must not pull a later visit to its report.
  it('does not resume a finished analysis left over from an earlier visit', () => {
    render(<MockInterviewPageClient />);
    expect(screen.getByText('setup')).toBeTruthy();
    expect(lifecycle.options!.resumeFinished).toBe(false);
  });

  it('skips the analysis when the candidate never answered', () => {
    render(<MockInterviewPageClient />);
    act(() => callHook.onEnded!(ended({ transcript: [{ speaker: 'interviewer', text: 'Hola' }] })));
    expect(screen.getByText('end:noAnswers')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('starts the analysis and opens the report when its job completes', async () => {
    fetchMock.mockResolvedValue({ json: async () => ({ success: true, jobId: 'job_1' }) });
    render(<MockInterviewPageClient />);
    act(() => callHook.onEnded!(ended()));

    expect(screen.getByText('end:preparing')).toBeTruthy();
    await waitFor(() => expect(follow).toHaveBeenCalledWith('job_1'));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ sessionId: 's1', locale: 'es' });

    act(() => lifecycle.options!.onComplete({ resultId: 'mi_1' }));
    expect(push).toHaveBeenCalledWith('/mock-interview/mi_1');
  });

  it('opens an existing report straight away', async () => {
    fetchMock.mockResolvedValue({ json: async () => ({ success: true, resultId: 'mi_9' }) });
    render(<MockInterviewPageClient />);
    act(() => callHook.onEnded!(ended()));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/mock-interview/mi_9'));
  });

  it('offers a retry when the analysis cannot start', async () => {
    fetchMock.mockResolvedValue({ json: async () => ({ success: false, error: 'SERVER_ERROR' }) });
    render(<MockInterviewPageClient />);
    act(() => callHook.onEnded!(ended()));
    expect(await screen.findByText('end:analysisFailed')).toBeTruthy();
  });

  it('says the interview could not be saved when the end call failed', () => {
    render(<MockInterviewPageClient />);
    act(() => callHook.onEnded!(ended({ saved: false })));
    expect(screen.getByText('end:notSaved')).toBeTruthy();
  });

  it('shows the trial upsell only once the free minutes are really spent', () => {
    // The call stayed open on the server (end failed), so it still holds its whole reservation.
    queries.quota = {
      unlimited: false,
      limitSeconds: 180,
      usedSeconds: 180,
      remainingSeconds: 0,
      window: 'lifetime',
      trial: true,
    };
    render(<MockInterviewPageClient />);
    act(() => callHook.onEnded!(ended({ saved: false })));
    expect(screen.getByText('end:notSaved')).toBeTruthy();
    expect(screen.queryByText(/:trial/)).toBeNull();
  });

  it('offers to prepare the report of a finished call that has none, then follows its analysis', async () => {
    queries.pending = { sessionId: 's7', company: 'amazon', role: 'PM', endedAt: 1 };
    fetchMock.mockResolvedValue({ json: async () => ({ success: true, jobId: 'job_7' }) });
    render(<MockInterviewPageClient />);

    act(() => screen.getByRole('button', { name: 'pending.prepare' }).click());
    expect(screen.getByText('end:preparing')).toBeTruthy();
    await waitFor(() => expect(follow).toHaveBeenCalledWith('job_7'));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ sessionId: 's7', locale: 'es' });

    act(() => lifecycle.options!.onComplete({ resultId: 'mi_7' }));
    expect(push).toHaveBeenCalledWith('/mock-interview/mi_7');
  });

  it('shows no reminder when every call has its report', () => {
    render(<MockInterviewPageClient />);
    expect(screen.queryByRole('button', { name: 'pending.prepare' })).toBeNull();
  });
});

import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const jobCallbacks = vi.hoisted(() => ({ current: null as null | { onComplete: (d: unknown) => void } }));
vi.mock('@/hooks/use-ai-job', () => ({
  useAiJob: (_id: unknown, callbacks: { onComplete: (d: unknown) => void }) => {
    jobCallbacks.current = callbacks;
    return {};
  },
}));
vi.mock('@/hooks/use-error-reporter', () => ({ useErrorReporter: () => vi.fn() }));
const fetchMock = vi.hoisted(() =>
  vi.fn(async () => ({ ok: true, json: async () => ({ success: true, jobId: 'job_q' }) })),
);
vi.stubGlobal('fetch', fetchMock);

import { useResumeQuestions } from '@/app/[locale]/(app)/resume-builder/_hooks/use-resume-questions';
import type { Id } from '../../../../convex/_generated/dataModel';

const docId = 'doc_1' as Id<'resumeDocuments'>;
const questions = [{ question: '¿Cuántos?', why: '', suggestion: '', source: '' }];

describe('useResumeQuestions', () => {
  afterEach(() => fetchMock.mockClear());

  it('keeps paid questions after closing and reopens them for the same field without asking again', async () => {
    const { result } = renderHook(() => useResumeQuestions(docId));
    await act(() => result.current.start({ target: 'summary', currentText: 'x' }));
    act(() => result.current.close()); // closed while running: still paid, still tracked
    expect(result.current.open).toBe(false);
    act(() => jobCallbacks.current?.onComplete({ questions }));
    await waitFor(() => expect(result.current.phase).toBe('ready'));

    act(() => result.current.close());
    await act(() => result.current.start({ target: 'summary', currentText: 'x' }));
    expect(result.current.open).toBe(true);
    expect(result.current.questions).toEqual(questions);
    expect(result.current.jobId).toBe('job_q');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.consume();
      result.current.close();
    });
    await act(() => result.current.start({ target: 'summary', currentText: 'x' }));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

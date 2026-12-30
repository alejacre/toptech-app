import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockUpdate } = vi.hoisted(() => ({ mockUpdate: vi.fn() }));
vi.mock('convex/react', () => ({ useMutation: () => mockUpdate }));
vi.mock('../../../../convex/_generated/api', () => ({
  api: { resumeDocuments: { updateSections: 'resumeDocuments:updateSections' } },
}));

import { useDocumentAutosave } from '@/app/[locale]/(app)/resume-builder/_hooks/use-document-autosave';
import type { Id } from '../../../../convex/_generated/dataModel';

const docId = 'doc_1' as Id<'resumeDocuments'>;

describe('useDocumentAutosave', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockUpdate.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('coalesces rapid edits into one save carrying only the touched sections', async () => {
    mockUpdate.mockResolvedValue('doc_1');
    const { result } = renderHook(() => useDocumentAutosave(docId));

    act(() => {
      result.current.queue({ patch: { summary: 'a' }, userEditedPaths: ['summary'] });
      result.current.queue({ patch: { summary: 'ab' }, userEditedPaths: ['summary'] });
      result.current.queue({ patch: { skills: ['x'] }, userEditedPaths: ['summary', 'skills.0'] });
    });
    expect(result.current.state).toBe('dirty');
    expect(mockUpdate).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1300);
    });

    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(mockUpdate).toHaveBeenCalledWith({
      id: docId,
      patch: { summary: 'ab', skills: ['x'] },
      title: undefined,
      userEditedPaths: ['summary', 'skills.0'],
    });
    expect(result.current.state).toBe('saved');
  });

  it('keeps the payload after a failure so retry sends the latest state', async () => {
    mockUpdate.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce('doc_1');
    const { result } = renderHook(() => useDocumentAutosave(docId));

    act(() => result.current.queue({ patch: { summary: 'a' }, userEditedPaths: ['summary'] }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1300);
    });
    expect(result.current.state).toBe('error');
    expect(result.current.hasPending()).toBe(true);

    // The user keeps typing while offline; the retry must carry both edits.
    act(() => result.current.queue({ patch: { skills: ['y'] }, userEditedPaths: ['summary', 'skills.0'] }));
    await act(async () => {
      await result.current.flush();
    });

    expect(mockUpdate).toHaveBeenLastCalledWith(
      expect.objectContaining({ patch: { summary: 'a', skills: ['y'] }, userEditedPaths: ['summary', 'skills.0'] }),
    );
    expect(result.current.state).toBe('saved');
    expect(result.current.hasPending()).toBe(false);
  });

  it('flushNow waits for a save in flight and then sends what was queued during it', async () => {
    let finishFirst: (value: string) => void = () => {};
    mockUpdate
      .mockImplementationOnce(() => new Promise((resolve) => (finishFirst = resolve)))
      .mockResolvedValue('doc_1');
    const { result } = renderHook(() => useDocumentAutosave(docId));

    act(() => result.current.queue({ patch: { summary: 'first' }, userEditedPaths: ['summary'] }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1300);
    });
    expect(mockUpdate).toHaveBeenCalledTimes(1);

    act(() => result.current.queue({ patch: { skills: ['SQL'] }, userEditedPaths: ['skills.0'] }));
    let done = false;
    const flushed = act(async () => {
      await result.current.flushNow();
      done = true;
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(done).toBe(false);
    finishFirst('doc_1');
    await flushed;

    expect(done).toBe(true);
    expect(mockUpdate).toHaveBeenCalledTimes(2);
    expect(mockUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ patch: { skills: ['SQL'] } }));
  });

  it('does not retry a rejected save on its own, and flushNow reports the failure', async () => {
    mockUpdate.mockRejectedValue(new Error('Resume document exceeds size limits'));
    const { result } = renderHook(() => useDocumentAutosave(docId));

    act(() => result.current.queue({ patch: { summary: 'x' }, userEditedPaths: ['summary'] }));
    let ok = true;
    await act(async () => {
      ok = await result.current.flushNow();
    });
    expect(ok).toBe(false);
    expect(result.current.state).toBe('error');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(mockUpdate).toHaveBeenCalledTimes(1);
  });
});

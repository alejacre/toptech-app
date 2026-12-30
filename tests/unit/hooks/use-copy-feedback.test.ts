import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useCopyFeedback } from '@/hooks/use-copy-feedback';

const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

function stubClipboard(writeText: () => Promise<void>): void {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
}

describe('useCopyFeedback', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    if (original) Object.defineProperty(navigator, 'clipboard', original);
    else Reflect.deleteProperty(navigator, 'clipboard');
  });

  it('marks the copied key and clears it after the duration', async () => {
    stubClipboard(() => Promise.resolve());
    const { result } = renderHook(() => useCopyFeedback<number>());

    await act(() => result.current.copy('text', 1));
    expect(result.current.copied).toBe(1);

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(result.current.copied).toBeNull();
  });

  it('gives a repeated copy of the same key its full duration', async () => {
    stubClipboard(() => Promise.resolve());
    const { result } = renderHook(() => useCopyFeedback<number>());

    await act(() => result.current.copy('text', 0));
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    await act(() => result.current.copy('text', 0));
    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(result.current.copied).toBe(0);
  });

  it('keeps a newer key for its full duration when an older copy was still showing', async () => {
    stubClipboard(() => Promise.resolve());
    const { result } = renderHook(() => useCopyFeedback<number>());

    await act(() => result.current.copy('a', 0));
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    await act(() => result.current.copy('b', 1));
    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(result.current.copied).toBe(1);
  });

  it('claims nothing when the clipboard refuses', async () => {
    stubClipboard(() => Promise.reject(new Error('NotAllowedError')));
    const { result } = renderHook(() => useCopyFeedback<number>());

    let accepted: boolean | undefined;
    await act(async () => {
      accepted = await result.current.copy('text', 1);
    });

    expect(accepted).toBe(false);
    expect(result.current.copied).toBeNull();
  });

  it('leaves no timer running after unmount', async () => {
    stubClipboard(() => Promise.resolve());
    const { result, unmount } = renderHook(() => useCopyFeedback<number>());

    await act(() => result.current.copy('text', 1));
    unmount();

    expect(vi.getTimerCount()).toBe(0);
  });
});

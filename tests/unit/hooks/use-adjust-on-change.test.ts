import { describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { useAdjustOnChange } from '@/hooks/use-adjust-on-change';

/** Editable local copy of `source` that re-seeds whenever `source` changes. */
function useSeededDraft(source: string) {
  const [draft, setDraft] = useState(source);
  const [adjustments, setAdjustments] = useState(0);
  useAdjustOnChange(() => {
    setDraft(source);
    setAdjustments((n) => n + 1);
  }, [source]);
  return { draft, setDraft, adjustments };
}

describe('useAdjustOnChange', () => {
  it('does not run on the first render: the initial state is already seeded', () => {
    const { result } = renderHook(() => useSeededDraft('a'));
    expect(result.current.draft).toBe('a');
    expect(result.current.adjustments).toBe(0);
  });

  it('re-seeds the draft when the source changes and leaves user edits alone otherwise', () => {
    const { result, rerender } = renderHook(({ source }) => useSeededDraft(source), {
      initialProps: { source: 'a' },
    });

    act(() => result.current.setDraft('typed by user'));
    rerender({ source: 'a' });
    expect(result.current.draft).toBe('typed by user');
    expect(result.current.adjustments).toBe(0);

    rerender({ source: 'b' });
    expect(result.current.draft).toBe('b');
    expect(result.current.adjustments).toBe(1);
  });

  it('compares each dependency with Object.is, so an equal re-created array does not fire', () => {
    const adjust = vi.fn();
    const { rerender } = renderHook(({ deps }) => useAdjustOnChange(adjust, deps), {
      initialProps: { deps: ['q', 'all', 1] as unknown[] },
    });
    rerender({ deps: ['q', 'all', 1] });
    expect(adjust).not.toHaveBeenCalled();
    rerender({ deps: ['q', 'active', 1] });
    expect(adjust).toHaveBeenCalledTimes(1);
    rerender({ deps: ['q', 'active', NaN] });
    rerender({ deps: ['q', 'active', NaN] });
    expect(adjust).toHaveBeenCalledTimes(2);
  });
});

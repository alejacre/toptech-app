import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useSheetBox } from '@/components/assistant/use-panel-viewport';

/** A phone-sized (or not) window whose visual viewport shrinks when the keyboard opens. */
function fakeViewport(isPhone: boolean) {
  const viewport = Object.assign(new EventTarget(), { offsetTop: 0, height: 844 });
  vi.stubGlobal('visualViewport', viewport);
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: isPhone, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  );
  return {
    openKeyboard(height: number, offsetTop: number) {
      viewport.height = height;
      viewport.offsetTop = offsetTop;
      act(() => {
        viewport.dispatchEvent(new Event('resize'));
      });
    },
  };
}

describe('useSheetBox', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('follows the space the keyboard leaves on a phone', () => {
    const screen = fakeViewport(true);
    const { result } = renderHook(() => useSheetBox(true));
    expect(result.current).toEqual({ top: 0, height: 844 });

    screen.openKeyboard(508, 12);

    expect(result.current).toEqual({ top: 12, height: 508 });
  });

  it('leaves wider screens and a closed panel to their CSS layout', () => {
    fakeViewport(false);
    expect(renderHook(() => useSheetBox(true)).result.current).toBeNull();

    fakeViewport(true);
    expect(renderHook(() => useSheetBox(false)).result.current).toBeNull();
  });
});

import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { oneOf, useQueryParam } from '@/hooks/use-query-param';

const nav = vi.hoisted(() => ({ search: '' }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(nav.search) }));

const isStatus = oneOf(['all', 'new', 'closed']);
const setup = () => renderHook(() => useQueryParam('status', 'all', isStatus));

function openAt(search: string) {
  nav.search = search;
  window.history.replaceState(null, '', `/admin/enterprise${search}`);
}

describe('useQueryParam', () => {
  beforeEach(() => openAt(''));

  it('starts from the URL and reads an unknown value as the default', () => {
    openAt('?status=closed');
    expect(setup().result.current[0]).toBe('closed');
    openAt('?status=nope');
    expect(setup().result.current[0]).toBe('all');
  });

  it('writes the value next to the other parameters and drops it at the default', () => {
    openAt('?tool=salary#list');
    const { result } = setup();

    act(() => result.current[1]('new'));
    expect(result.current[0]).toBe('new');
    expect(window.location.search).toBe('?tool=salary&status=new');
    expect(window.location.hash).toBe('#list');

    act(() => result.current[1]('all'));
    expect(window.location.search).toBe('?tool=salary');
  });

  it('opens on `initial` only when the URL names nothing', () => {
    const open = () => renderHook(() => useQueryParam('status', 'all', isStatus, 'new')).result.current[0];
    expect(open()).toBe('new');
    openAt('?status=closed');
    expect(open()).toBe('closed');
  });

  it('writes the default too when the view opened elsewhere, so a refresh stays on it', () => {
    openAt('?imported=1');
    const { result } = renderHook(() => useQueryParam('status', 'all', isStatus, 'new'));
    act(() => result.current[1]('all'));
    expect(window.location.search).toBe('?imported=1&status=all');
  });

  it("does not carry Next's history state, which would hide the change from its router", () => {
    window.history.replaceState({ __NA: true }, '', '/admin/enterprise');
    const { result } = setup();
    act(() => result.current[1]('new'));
    expect(window.history.state).toBeNull();
  });

  it('falls back to the default when the open value stops being an option', () => {
    openAt('?status=new');
    const { result, rerender } = renderHook(({ options }) => useQueryParam('status', 'all', oneOf(options)), {
      initialProps: { options: ['all', 'new'] },
    });
    expect(result.current[0]).toBe('new');
    rerender({ options: ['all'] });
    expect(result.current[0]).toBe('all');
  });

  it('follows the URL when it changes under the view', () => {
    const { result, rerender } = setup();
    act(() => result.current[1]('new'));
    nav.search = '?status=closed';
    rerender();
    expect(result.current[0]).toBe('closed');
  });
});

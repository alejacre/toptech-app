import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

vi.mock('@/lib/utils/browser-context', () => ({
  collectBrowserContext: () => ({ userAgent: 'test-agent', language: 'es' }),
}));

import { useErrorReporter } from '@/hooks/use-error-reporter';

const fetchMock = vi.fn();

function lastBody(): Record<string, unknown> {
  const [, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
  return JSON.parse(init.body as string);
}

describe('useErrorReporter', () => {
  beforeEach(() => {
    fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('posts to /api/error-log instead of writing Convex directly', () => {
    const { result } = renderHook(() => useErrorReporter());
    act(() => {
      result.current({
        feature: 'cvRoast',
        errorType: 'api_error',
        error: new Error('Something broke'),
        phase: 'submission',
      });
    });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/error-log');
    expect(init.method).toBe('POST');
    expect(lastBody()).toMatchObject({
      feature: 'cvRoast',
      errorType: 'api_error',
      errorMessage: 'Something broke',
      phase: 'submission',
      browserInfo: { userAgent: 'test-agent', language: 'es' },
    });
    expect(typeof lastBody().pageUrl).toBe('string');
    expect(typeof lastBody().errorStack).toBe('string');
  });

  it('stringifies non-Error values', () => {
    const { result } = renderHook(() => useErrorReporter());
    act(() => {
      result.current({ feature: 'salary', errorType: 'unknown', error: 'string error', phase: 'parsing' });
    });
    expect(lastBody()).toMatchObject({ errorMessage: 'string error' });
    expect(lastBody().errorStack).toBeUndefined();
  });

  it('forwards CV size metadata but has no channel for email, file name or CV text', () => {
    const { result } = renderHook(() => useErrorReporter());
    act(() => {
      result.current({
        feature: 'cvRoast',
        errorType: 'upload',
        error: new Error('fail'),
        phase: 'upload',
        cvFileSize: 1024,
      });
    });
    const body = lastBody();
    expect(body).toMatchObject({ cvFileSize: 1024 });
    for (const field of ['cvContent', 'email', 'cvFileName', 'cvFileId']) expect(body).not.toHaveProperty(field);
  });

  it('reports the page URL without role, token or email query parameters', () => {
    window.history.pushState({}, '', '/es/salary?role=Head%20of%20Data&token=tok_placeholder&days=7');
    const { result } = renderHook(() => useErrorReporter());
    act(() => {
      result.current({ feature: 'salary', errorType: 'api_error', error: new Error('x'), phase: 'submission' });
    });
    expect(lastBody().pageUrl).toBe(`${window.location.origin}/es/salary?days=7`);
    window.history.pushState({}, '', '/');
  });

  it('swallows network failures with a warning', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network error'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { result } = renderHook(() => useErrorReporter());
    expect(() => {
      act(() => {
        result.current({ feature: 'test', errorType: 'test', error: new Error('x'), phase: 'test' });
      });
    }).not.toThrow();
    await vi.waitFor(() => expect(warnSpy).toHaveBeenCalled());
    warnSpy.mockRestore();
  });
});

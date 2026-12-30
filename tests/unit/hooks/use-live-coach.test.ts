import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useLiveCoach } from '@/hooks/use-live-coach';

function streamed(chunks: string[], status = 200) {
  const encoder = new TextEncoder();
  let i = 0;
  return {
    ok: status >= 200 && status < 300,
    status,
    body: {
      getReader: () => ({
        read: async () =>
          i < chunks.length ? { done: false, value: encoder.encode(chunks[i++]) } : { done: true, value: undefined },
      }),
    },
  };
}

const fetchMock = vi.fn();
const tipRequest = { sessionId: 's1', question: '¿Un reto?', answer: 'Migré pagos', turnIndex: 1 };

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe('useLiveCoach', () => {
  it('streams a tip for an answer', async () => {
    fetchMock.mockResolvedValue(streamed(['Da ', 'una cifra.']));
    const { result } = renderHook(() => useLiveCoach({ enabled: true }));

    await act(async () => {
      await result.current.request(tipRequest);
    });

    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual(tipRequest);
    expect(result.current.tips).toEqual([
      { turnIndex: 1, question: '¿Un reto?', text: 'Da una cifra.', streaming: false },
    ]);
  });

  it('does not ask while disabled', async () => {
    const { result } = renderHook(() => useLiveCoach({ enabled: false }));
    await act(async () => {
      await result.current.request(tipRequest);
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails silently and stops asking once the server says no more tips', async () => {
    fetchMock.mockResolvedValue(streamed([], 429));
    const { result } = renderHook(() => useLiveCoach({ enabled: true }));
    await act(async () => {
      await result.current.request(tipRequest);
      await result.current.request({ ...tipRequest, turnIndex: 3 });
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.current.tips).toEqual([]);

    act(() => result.current.reset());
    fetchMock.mockResolvedValue(streamed(['Bien.']));
    await act(async () => {
      await result.current.request({ ...tipRequest, turnIndex: 5 });
    });
    expect(result.current.tips.map((tip) => tip.turnIndex)).toEqual([5]);
  });

  it('drops a tip whose request errors', async () => {
    fetchMock.mockRejectedValue(new Error('network'));
    const { result } = renderHook(() => useLiveCoach({ enabled: true }));
    await act(async () => {
      await result.current.request(tipRequest);
    });
    expect(result.current.tips).toEqual([]);
  });
});

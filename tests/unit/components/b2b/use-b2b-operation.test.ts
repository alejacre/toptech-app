import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useB2BOperation } from '@/components/b2b/use-b2b-operation';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

describe('useB2BOperation', () => {
  it('locks concurrent operations until the active mutation settles', async () => {
    const pending = deferred<void>();
    const first = vi.fn(() => pending.promise);
    const second = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useB2BOperation());

    let firstResult!: Promise<boolean>;
    await act(async () => {
      firstResult = result.current.runOperation('first', first, { success: 'done', error: 'failed' });
      await expect(result.current.runOperation('second', second, { success: 'done', error: 'failed' })).resolves.toBe(
        false,
      );
    });

    expect(result.current.pendingKey).toBe('first');
    expect(second).not.toHaveBeenCalled();

    await act(async () => {
      pending.resolve();
      await expect(firstResult).resolves.toBe(true);
    });

    expect(result.current.pendingKey).toBeNull();
    expect(result.current.feedback).toEqual({ kind: 'success', message: 'done' });
  });

  it('surfaces a contextual failure and permits a successful retry', async () => {
    const operation = vi.fn().mockRejectedValueOnce(new Error('conflict')).mockResolvedValueOnce(undefined);
    const { result } = renderHook(() => useB2BOperation());

    await act(async () => {
      await expect(
        result.current.runOperation('update', operation, { success: 'updated', error: 'update failed' }),
      ).resolves.toBe(false);
    });
    expect(result.current.feedback).toEqual({ kind: 'error', message: 'update failed' });

    await act(async () => {
      await expect(
        result.current.runOperation('update', operation, { success: 'updated', error: 'update failed' }),
      ).resolves.toBe(true);
    });
    expect(result.current.feedback).toEqual({ kind: 'success', message: 'updated' });
  });
});

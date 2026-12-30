'use client';

import { useCallback, useRef, useState } from 'react';

export type B2BOperationFeedback = {
  kind: 'success' | 'error';
  message: string;
};

type OperationMessages = {
  success: string;
  error: string;
};

export function useB2BOperation() {
  const activeOperation = useRef<string | null>(null);
  const [pendingKey, setPendingKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<B2BOperationFeedback | null>(null);

  const runOperation = useCallback(
    async (key: string, operation: () => Promise<unknown>, messages: OperationMessages): Promise<boolean> => {
      if (activeOperation.current !== null) return false;

      activeOperation.current = key;
      setPendingKey(key);
      setFeedback(null);

      try {
        await operation();
        setFeedback({ kind: 'success', message: messages.success });
        return true;
      } catch {
        setFeedback({ kind: 'error', message: messages.error });
        return false;
      } finally {
        activeOperation.current = null;
        setPendingKey(null);
      }
    },
    [],
  );

  return { feedback, pendingKey, runOperation };
}

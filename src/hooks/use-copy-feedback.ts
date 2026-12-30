import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Copies text and remembers which item was copied for `durationMs`, so a button
 * can show its check. A refused clipboard (permissions, insecure context) claims
 * nothing. Each copy restarts the timer, including a repeat of the same item,
 * and no timer outlives the component.
 */
export function useCopyFeedback<T>(durationMs = 2000): {
  copied: T | null;
  copy: (text: string, key: T) => Promise<boolean>;
} {
  const [copied, setCopied] = useState<T | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = useCallback(
    async (text: string, key: T): Promise<boolean> => {
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        return false;
      }
      clearTimeout(timer.current);
      setCopied(key);
      timer.current = setTimeout(() => setCopied(null), durationMs);
      return true;
    },
    [durationMs],
  );

  return { copied, copy };
}

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoiceCoachTip } from '../../convex/lib/voiceInterviewValidators';

export interface CoachTip extends VoiceCoachTip {
  /** Still streaming from the server. */
  streaming: boolean;
}

export interface CoachRequest {
  sessionId: string;
  question: string;
  answer: string;
  turnIndex: number;
}

const COACH_ENDPOINT = '/api/mock-interview/voice/coach';
/** Tips kept on screen: the latest plus a short history. */
const MAX_TIPS_SHOWN = 6;

/**
 * Optional live feedback: after each answer, asks the coach route for a short
 * tip and streams it in. Failures are silent (no tip); once the server says
 * feedback is off (403) or the tip budget is spent (429), it stops asking.
 */
export function useLiveCoach({ enabled }: { enabled: boolean }) {
  const [tips, setTips] = useState<CoachTip[]>([]);
  const stoppedRef = useRef(false);
  const enabledRef = useRef(enabled);
  const controllersRef = useRef(new Set<AbortController>());
  useEffect(() => {
    enabledRef.current = enabled;
  });

  const updateTip = useCallback((turnIndex: number, patch: Partial<CoachTip>) => {
    setTips((current) => current.map((tip) => (tip.turnIndex === turnIndex ? { ...tip, ...patch } : tip)));
  }, []);

  const request = useCallback(
    async ({ sessionId, question, answer, turnIndex }: CoachRequest) => {
      if (!enabledRef.current || stoppedRef.current || !answer.trim()) return;
      const controller = new AbortController();
      controllersRef.current.add(controller);
      setTips((current) =>
        [...current.filter((tip) => tip.turnIndex !== turnIndex), { turnIndex, question, text: '', streaming: true }]
          .sort((a, b) => a.turnIndex - b.turnIndex)
          .slice(-MAX_TIPS_SHOWN),
      );
      try {
        const response = await fetch(COACH_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId, question, answer, turnIndex }),
          signal: controller.signal,
        });
        if (!response.ok || !response.body) {
          if (response.status === 403 || response.status === 429) stoppedRef.current = true;
          throw new Error(`coach ${response.status}`);
        }
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let text = '';
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          text += decoder.decode(value, { stream: true });
          updateTip(turnIndex, { text });
        }
        text += decoder.decode();
        if (!text.trim()) throw new Error('empty tip');
        updateTip(turnIndex, { text: text.trim(), streaming: false });
      } catch {
        // No tip this time: drop the placeholder quietly.
        setTips((current) => current.filter((tip) => tip.turnIndex !== turnIndex || tip.text.trim().length > 0));
        updateTip(turnIndex, { streaming: false });
      } finally {
        controllersRef.current.delete(controller);
      }
    },
    [updateTip],
  );

  /** A new call: forget the previous tips and the server's "stop". */
  const reset = useCallback(() => {
    for (const controller of controllersRef.current) controller.abort();
    controllersRef.current.clear();
    stoppedRef.current = false;
    setTips([]);
  }, []);

  useEffect(() => {
    const controllers = controllersRef.current;
    return () => {
      for (const controller of controllers) controller.abort();
    };
  }, []);

  return { tips, request, reset };
}

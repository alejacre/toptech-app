'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../../../../../convex/_generated/api';
import type { Id } from '../../../../../../convex/_generated/dataModel';
import type { ResumeDocumentContent } from '../../../../../../convex/lib/resumeDocumentValidators';

export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

const AUTOSAVE_DELAY_MS = 1200;

interface PendingSave {
  patch: Partial<ResumeDocumentContent>;
  title?: string;
  userEditedPaths: string[];
}

/**
 * Optimistic persistence for the editor. Local state is the source of truth;
 * every change is queued and flushed after a short pause (or on demand), and
 * only the sections that changed travel in the patch. A failed save keeps the
 * queue so a retry sends the latest state, and `beforeunload` warns while
 * anything is unsaved.
 */
export function useDocumentAutosave(documentId: Id<'resumeDocuments'>) {
  const updateSections = useMutation(api.resumeDocuments.updateSections);
  const [state, setState] = useState<SaveState>('idle');
  const pendingRef = useRef<PendingSave | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inFlightRef = useRef(false);
  const savingRef = useRef<Promise<void> | null>(null);
  // A rejected save (e.g. over the size caps) is not retried on a timer: it would fail forever.
  const failedRef = useRef(false);
  // The timer calls through a ref so `flush` never has to reference itself.
  const flushRef = useRef<() => Promise<boolean>>(async () => true);

  const schedule = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      void flushRef.current();
    }, AUTOSAVE_DELAY_MS);
  }, []);

  const flush = useCallback(async () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    const pending = pendingRef.current;
    if (!pending) return true;
    if (inFlightRef.current) return false;
    inFlightRef.current = true;
    pendingRef.current = null;
    setState('saving');
    let settle: () => void = () => {};
    savingRef.current = new Promise<void>((resolve) => {
      settle = resolve;
    });
    try {
      await updateSections({ id: documentId, ...pending });
      failedRef.current = false;
      // Edits made while saving are already queued; report their state, not ours.
      setState(pendingRef.current ? 'dirty' : 'saved');
      return true;
    } catch {
      // Put the failed payload back under anything queued since, so retry sends everything.
      // TS narrows the ref to null after the reset above; the mutation may have re-filled it.
      const queuedSince = pendingRef.current as PendingSave | null;
      pendingRef.current = queuedSince
        ? { ...pending, ...queuedSince, patch: { ...pending.patch, ...queuedSince.patch } }
        : pending;
      failedRef.current = true;
      setState('error');
      return false;
    } finally {
      inFlightRef.current = false;
      savingRef.current = null;
      settle();
      if (pendingRef.current && !timerRef.current && !failedRef.current) schedule();
    }
  }, [documentId, updateSections, schedule]);

  useEffect(() => {
    flushRef.current = flush;
  }, [flush]);

  const queue = useCallback(
    (change: PendingSave) => {
      const current = pendingRef.current;
      pendingRef.current = {
        patch: { ...current?.patch, ...change.patch },
        title: change.title ?? current?.title,
        userEditedPaths: change.userEditedPaths,
      };
      setState('dirty');
      schedule();
    },
    [schedule],
  );

  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => {
      if (pendingRef.current || inFlightRef.current) event.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  /**
   * Save everything queued so far and resolve once the server has it, even when
   * a save was already in flight. Resolves false when the save failed, so AI
   * assists (which read the stored document) and navigation can stop.
   */
  const flushNow = useCallback(async (): Promise<boolean> => {
    if (savingRef.current) await savingRef.current;
    return flush();
  }, [flush]);

  return { state, queue, flush, flushNow, hasPending: () => pendingRef.current !== null || inFlightRef.current };
}

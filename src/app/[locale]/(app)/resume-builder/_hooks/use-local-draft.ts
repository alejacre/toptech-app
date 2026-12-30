'use client';

import { useCallback, useState } from 'react';
import {
  RESUME_CAREER_LEVELS,
  type ResumeCareerLevel,
  type ResumeDocumentContent,
} from '../../../../../../convex/lib/resumeDocumentValidators';
import { normalizeResumeDocumentContent } from '@/lib/ai/utils/normalize-resume-document';
import type { InterviewStep } from '../_components/interview/interview';

const STORAGE_KEY = 'resumeBuilder.draft.v1';
/** A forgotten draft (often on a shared computer) is dropped rather than kept indefinitely. */
export const LOCAL_DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * A CV started without an account. It lives only in this browser until the
 * person signs up, then becomes a document (`resumeDocuments.create`) and the
 * copy here is cleared. Nothing is sent anywhere before that.
 */
export interface LocalDraft {
  content: ResumeDocumentContent;
  targetRole: string;
  careerLevel: ResumeCareerLevel;
  step: InterviewStep;
  updatedAt: number;
}

export function readLocalDraft(): LocalDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalDraft>;
    if (!parsed || typeof parsed !== 'object' || !parsed.content) return null;
    if (typeof parsed.updatedAt !== 'number' || Date.now() - parsed.updatedAt > LOCAL_DRAFT_MAX_AGE_MS) {
      clearLocalDraft();
      return null;
    }
    return {
      content: normalizeResumeDocumentContent(parsed.content),
      targetRole: typeof parsed.targetRole === 'string' ? parsed.targetRole.slice(0, 120) : '',
      careerLevel: RESUME_CAREER_LEVELS.includes(parsed.careerLevel as ResumeCareerLevel)
        ? (parsed.careerLevel as ResumeCareerLevel)
        : 'experienced',
      step: (parsed.step as InterviewStep) ?? 'contact',
      updatedAt: parsed.updatedAt,
    };
  } catch {
    return null;
  }
}

export function writeLocalDraft(draft: LocalDraft): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(draft));
  } catch {
    // Storage full or disabled: the draft simply is not kept across reloads.
  }
}

export function clearLocalDraft(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to clear.
  }
}

/** State + persistence for the guest interview. */
export function useLocalDraft(initial: LocalDraft) {
  const [draft, setDraft] = useState<LocalDraft>(initial);
  const update = useCallback((next: Partial<LocalDraft>) => {
    setDraft((prev) => {
      const merged = { ...prev, ...next, updatedAt: Date.now() };
      writeLocalDraft(merged);
      return merged;
    });
  }, []);
  return { draft, update };
}

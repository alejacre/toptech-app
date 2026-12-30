import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LOCAL_DRAFT_MAX_AGE_MS,
  readLocalDraft,
  writeLocalDraft,
} from '@/app/[locale]/(app)/resume-builder/_hooks/use-local-draft';
import { EMPTY_RESUME_CONTENT } from '@/lib/resume/empty-content';

const draft = (updatedAt: number) => ({
  content: { ...EMPTY_RESUME_CONTENT, header: { name: 'Invitada' } },
  targetRole: 'Analista',
  careerLevel: 'student' as const,
  step: 'skills' as const,
  updatedAt,
});

describe('guest draft storage', () => {
  afterEach(() => {
    localStorage.clear();
    vi.useRealTimers();
  });

  it('reads back a recent draft', () => {
    writeLocalDraft(draft(Date.now()));
    expect(readLocalDraft()).toMatchObject({ targetRole: 'Analista', careerLevel: 'student', step: 'skills' });
  });

  it('drops a draft older than a week instead of offering it to whoever signs in next', () => {
    writeLocalDraft(draft(Date.now() - LOCAL_DRAFT_MAX_AGE_MS - 1));
    expect(readLocalDraft()).toBeNull();
    expect(localStorage.getItem('resumeBuilder.draft.v1')).toBeNull();
  });

  it('ignores a corrupt draft', () => {
    localStorage.setItem('resumeBuilder.draft.v1', '{not json');
    expect(readLocalDraft()).toBeNull();
  });
});

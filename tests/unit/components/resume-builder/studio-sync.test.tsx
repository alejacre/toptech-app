import React from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, screen } from '../../../utils/render';
import { mockUseMutation } from '../../../mocks/convex';
import type { Doc } from '../../../../convex/_generated/dataModel';

// The PDF button reads entitlements through the auth provider; the export is not under test here.
vi.mock('@/components/shared/download-pdf-button', () => ({ DownloadPdfButton: () => null }));
globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

vi.mock('@/app/[locale]/(app)/resume-builder/_hooks/use-resume-assist', () => ({
  useResumeAssist: () => ({ request: null, phase: 'idle', error: null, proposals: [], start: vi.fn(), close: vi.fn() }),
}));

import { Studio } from '@/app/[locale]/(app)/resume-builder/_components/studio/studio';

const noop = () => undefined;
const studio = (d: Doc<'resumeDocuments'>) => (
  <Studio doc={d} assistsRemaining={null} onDuplicate={noop} onExported={noop} />
);

function doc(summary: string, updatedAt: number): Doc<'resumeDocuments'> {
  return {
    _id: 'doc1',
    _creationTime: 1,
    userId: 'u1',
    title: 'CV',
    locale: 'es',
    header: { name: 'Laura' },
    summary,
    experiences: [],
    education: [],
    skills: [],
    languages: [],
    certifications: [],
    customSections: [],
    userEditedPaths: [],
    createdAt: 1,
    updatedAt,
  } as unknown as Doc<'resumeDocuments'>;
}

const summaryField = () => screen.getByLabelText(/^summary/, { selector: 'textarea' }) as HTMLTextAreaElement;

describe('Studio with outside writes', () => {
  const updateSections = vi.fn().mockResolvedValue(undefined);
  beforeEach(() => {
    vi.useRealTimers();
    updateSections.mockClear();
    mockUseMutation.mockReturnValue(updateSections);
  });

  it('shows an edit the assistant applied while the page was open', () => {
    const { rerender } = render(studio(doc('Old summary', 1)));
    expect(summaryField().value).toBe('Old summary');

    rerender(studio(doc('Summary from the assistant', 2)));

    expect(summaryField().value).toBe('Summary from the assistant');
  });

  it('keeps what the user is typing, then adopts the server copy once it is saved', async () => {
    vi.useFakeTimers();
    const { rerender } = render(studio(doc('Old summary', 1)));
    fireEvent.change(summaryField(), { target: { value: 'Typed by me' } });

    rerender(studio(doc('Summary from the assistant', 2)));
    expect(summaryField().value).toBe('Typed by me');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1500);
    });
    expect(updateSections).toHaveBeenCalledWith(expect.objectContaining({ patch: { summary: 'Typed by me' } }));
    rerender(studio(doc('Typed by me', 3)));
    expect(summaryField().value).toBe('Typed by me');
  });
});

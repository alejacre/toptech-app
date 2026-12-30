import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  parseCV: vi.fn(),
  extractCVPageAsImage: vi.fn(),
  /** What the page hands to `run.start`: builds the request body or throws. */
  prepare: null as null | (() => Promise<Record<string, unknown>>),
}));

vi.mock('convex/react', () => ({ useQuery: () => undefined, useMutation: () => vi.fn() }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('@/hooks/use-tool-prefill', () => ({ usePrefillOnce: () => undefined }));
vi.mock('@/lib/analytics', () => ({ analytics: { cvRoastStarted: vi.fn(), cvRoastCompleted: vi.fn() } }));
vi.mock('@/lib/parsers/pdf-parser', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/parsers/pdf-parser')>()),
  parseCV: mocks.parseCV,
  extractCVPageAsImage: mocks.extractCVPageAsImage,
}));
vi.mock('@/lib/tool-run/use-tool-run', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/tool-run/use-tool-run')>()),
  useToolRun: () => ({
    row: null,
    reset: vi.fn(),
    start: (prepare: typeof mocks.prepare) => {
      mocks.prepare = prepare;
    },
  }),
}));
vi.mock('@/components/tools/tool-page', () => ({ ToolPage: ({ form }: { form: React.ReactNode }) => <>{form}</> }));
vi.mock('@/app/[locale]/(app)/cv-roast/_components/cv-roast-result', () => ({ CvRoastResult: () => null }));
vi.mock('@/app/[locale]/(app)/cv-roast/_components/cv-roast-wizard', () => ({
  CvRoastWizard: ({ onFileSelect, onSubmit }: { onFileSelect: (file: File) => void; onSubmit: () => void }) => (
    <>
      <button onClick={() => onFileSelect(new File(['CV placeholder'], 'cv.pdf', { type: 'application/pdf' }))}>
        pick
      </button>
      <button onClick={onSubmit}>submit</button>
    </>
  ),
}));

import CVRoastPageClient from '@/app/[locale]/(app)/cv-roast/cv-roast-page-client';
import { UserFacingError } from '@/lib/tool-run/use-tool-run';

function submitFile(): Promise<Record<string, unknown>> {
  render(<CVRoastPageClient />);
  fireEvent.click(screen.getByText('pick'));
  fireEvent.click(screen.getByText('submit'));
  return mocks.prepare!();
}

describe('CV Roast request from an uploaded file', () => {
  beforeEach(() => {
    mocks.prepare = null;
    mocks.extractCVPageAsImage.mockResolvedValue({ base64: 'c3ludGhldGlj', mediaType: 'image/jpeg', totalPages: 2 });
  });

  it('tells the user a page could not be read instead of analyzing the rest', async () => {
    mocks.parseCV.mockRejectedValue(new Error('PDF_PAGE_UNREADABLE'));

    const error = await submitFile().catch((err: unknown) => err);

    expect(error).toBeInstanceOf(UserFacingError);
    expect((error as Error).message).toBe('validation.cvPageUnreadable');
  });

  it('still sends a scanned CV as its page image', async () => {
    mocks.parseCV.mockRejectedValue(new Error('PDF_NO_TEXT'));

    await expect(submitFile()).resolves.toMatchObject({ cvContent: '[SCANNED_PDF]', isScannedPdf: true });
  });
});

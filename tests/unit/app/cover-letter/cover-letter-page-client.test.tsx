import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * The job picker of the cover letter: the list it picks from does not carry
 * the job description (it lives in jobApplicationDetails), so the picked
 * application's description comes from `jobApplications.getById`.
 */

const { queries } = vi.hoisted(() => ({
  queries: { byId: undefined as unknown, byIdArgs: [] as unknown[] },
}));

vi.mock('convex/react', () => ({
  useQuery: (ref: unknown, args: unknown) => {
    if (ref === 'jobApplications.getById') {
      queries.byIdArgs.push(args);
      return args === 'skip' ? undefined : queries.byId;
    }
    if (ref === 'jobApplications.getMyJobSummaries') return [{ _id: 'job1', company: 'Acme', role: 'PM' }];
    return undefined;
  },
  useMutation: () => vi.fn(),
}));
vi.mock('../../../../convex/_generated/api', () => ({
  api: {
    jobApplications: { getById: 'jobApplications.getById', getMyJobSummaries: 'jobApplications.getMyJobSummaries' },
    cvRoasts: { getMyRecent: 'cvRoasts.getMyRecent', getById: 'cvRoasts.getById' },
    coverLetters: { getMyRecent: 'coverLetters.getMyRecent', getById: 'coverLetters.getById' },
    resumeDocuments: { getById: 'resumeDocuments.getById' },
  },
}));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock('@/hooks/use-tool-prefill', () => ({ usePrefillOnce: () => undefined }));
vi.mock('@/lib/tool-run/use-tool-run', () => ({
  useToolRun: () => ({ row: null, busy: false, start: vi.fn(), reset: vi.fn() }),
}));
vi.mock('@/lib/analytics', () => ({ analytics: { coverLetterStarted: vi.fn(), coverLetterCompleted: vi.fn() } }));
vi.mock('@/components/tools/tool-page', () => ({
  ToolPage: ({ form }: { form: React.ReactNode }) => <div>{form}</div>,
}));
vi.mock('@/app/[locale]/(app)/cover-letter/_components/cover-letter-wizard', () => ({
  CoverLetterWizard: ({
    jobDescription,
    company,
    onJobIdChange,
  }: {
    jobDescription: string;
    company: string;
    onJobIdChange: (id: string | null, job?: { _id: string; company: string; role: string }) => void;
  }) => (
    <div>
      <button type="button" onClick={() => onJobIdChange('job1', { _id: 'job1', company: 'Acme', role: 'PM' })}>
        pick
      </button>
      <p data-testid="company">{company}</p>
      <p data-testid="description">{jobDescription}</p>
    </div>
  ),
}));

import CoverLetterPageClient from '@/app/[locale]/(app)/cover-letter/cover-letter-page-client';

describe('cover letter job picker', () => {
  it('fills the description of the picked application from getById', async () => {
    queries.byId = { _id: 'job1', company: 'Acme', role: 'PM', jobDescription: 'Posting from details' };
    const user = userEvent.setup();
    render(<CoverLetterPageClient />);
    expect(screen.getByTestId('description')).toHaveTextContent('');

    await user.click(screen.getByRole('button', { name: 'pick' }));

    expect(queries.byIdArgs).toContainEqual({ id: 'job1' });
    expect(screen.getByTestId('company')).toHaveTextContent('Acme');
    expect(screen.getByTestId('description')).toHaveTextContent('Posting from details');
  });
});

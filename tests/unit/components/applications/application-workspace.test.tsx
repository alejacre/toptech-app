import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getFunctionName } from 'convex/server';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';
import { buildWorkspace } from '../../../../convex/lib/applicationWorkspace';

const mocks = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('@/hooks/use-job-search-events', () => ({ useJobSearchEvents: () => mocks.track }));
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useFormatter: () => ({ dateTime: () => 'date' }),
}));

// The fit analysis has its own suite; here it only has to be on the page.
vi.mock('@/components/applications/job-fit-section', () => ({
  JobFitSection: (props: { jobId: string; hasJobDescription: boolean }) => (
    <section data-testid="job-fit" data-job-id={props.jobId} data-has-description={String(props.hasJobDescription)} />
  ),
}));

import { ApplicationWorkspace } from '@/components/applications/application-workspace';

const calls: Record<string, ReturnType<typeof vi.fn>> = {};
beforeEach(() => {
  for (const key of Object.keys(calls)) delete calls[key];
  mockUseMutation.mockImplementation(((ref: unknown) => {
    const name = getFunctionName(ref as never);
    calls[name] ??= vi.fn(() => Promise.resolve(null));
    return calls[name];
  }) as never);
});

const job = {
  id: 'j1',
  company: 'Glovo',
  role: 'FE',
  status: 'saved' as const,
  hasJobDescription: true,
  appliedAt: null,
  interviewAt: null,
};

describe('ApplicationWorkspace', () => {
  it('lists the seven steps, highlights the next one and links it to the tool with the job', () => {
    mockUseQuery.mockReturnValue({
      job,
      roastScore: null,
      ...buildWorkspace({ jobId: 'j1', status: 'saved', now: 1, coverLetterId: 'c1' }),
    });
    render(<ApplicationWorkspace id="j1" />);
    const steps = within(screen.getByRole('list')).getAllByRole('listitem');
    expect(steps).toHaveLength(7);
    expect(steps[0]).toHaveAttribute('aria-current', 'step');
    expect(within(steps[0]).getByRole('link', { name: /steps.cvRoast.cta/ })).toHaveAttribute(
      'href',
      '/cv-roast?jobId=j1',
    );
    expect(within(steps[3]).getByText(/states\.done/)).toBeInTheDocument();
    // Only the next step explains itself; the rest are one line each.
    expect(screen.getByText('steps.cvRoast.body')).toBeInTheDocument();
    expect(screen.queryByText('steps.salary.body')).not.toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '14');
  });

  it('shows the job fit analysis above the steps, so "Abrir" keeps the feature', () => {
    mockUseQuery.mockReturnValue({
      job,
      roastScore: null,
      ...buildWorkspace({ jobId: 'j1', status: 'saved', now: 1 }),
    });
    render(<ApplicationWorkspace id="j1" />);
    const fit = screen.getByTestId('job-fit');
    expect(fit).toHaveAttribute('data-job-id', 'j1');
    expect(fit).toHaveAttribute('data-has-description', 'true');
    expect(fit.compareDocumentPosition(screen.getByRole('list')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('marks the application applied from the last step', async () => {
    mockUseQuery.mockReturnValue({
      job,
      roastScore: null,
      ...buildWorkspace({ jobId: 'j1', status: 'saved', now: 1 }),
    });
    const user = userEvent.setup();
    render(<ApplicationWorkspace id="j1" />);
    await user.click(screen.getByRole('button', { name: 'markApplied' }));
    expect(calls['jobApplications:updateStatus']).toHaveBeenCalledWith({ id: 'j1', status: 'applied' });
  });

  it('says so when marking the application applied fails, without tracking it', async () => {
    mockUseQuery.mockReturnValue({
      job,
      roastScore: null,
      ...buildWorkspace({ jobId: 'j1', status: 'saved', now: 1 }),
    });
    mocks.track.mockClear();
    calls['jobApplications:updateStatus'] = vi.fn(() => Promise.reject(new Error('offline')));
    const user = userEvent.setup();
    render(<ApplicationWorkspace id="j1" />);
    await user.click(screen.getByRole('button', { name: 'markApplied' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('saveError');
    expect(mocks.track).not.toHaveBeenCalledWith('application_status_changed', expect.anything(), expect.anything());
  });

  it('shows a not-found state', () => {
    mockUseQuery.mockReturnValue(null);
    render(<ApplicationWorkspace id="nope" />);
    expect(screen.getByText('notFound')).toBeInTheDocument();
  });
});

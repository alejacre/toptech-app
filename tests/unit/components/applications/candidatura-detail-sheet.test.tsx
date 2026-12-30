import React from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';
import type { Id } from '../../../../convex/_generated/dataModel';

vi.mock('@/hooks/use-job-search-events', () => ({ useJobSearchEvents: () => vi.fn() }));
// The sections have their own suites; here only their order matters.
vi.mock('@/components/applications/job-fit-section', () => ({
  JobFitSection: () => <section data-testid="job-fit" />,
}));
vi.mock('@/components/applications/application-tracking-section', () => ({
  ApplicationTrackingSection: () => <section data-testid="tracking" />,
}));
vi.mock('@/components/applications/application-progress-section', () => ({
  ApplicationProgressSection: () => <section data-testid="progress" />,
}));

import { CandidaturaDetailSheet } from '@/components/applications/candidatura-detail-sheet';

const job = {
  _id: 'j1',
  company: 'Glovo',
  role: 'FE',
  status: 'saved',
  jobDescription: 'Descripción',
  createdAt: 1,
  updatedAt: 1,
};

function isBefore(a: Element, b: Element): boolean {
  return Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
}

describe('CandidaturaDetailSheet', () => {
  it('puts the job fit analysis first, above the status and tracking', () => {
    mockUseQuery.mockImplementation(((ref: unknown) =>
      getFunctionName(ref as never) === 'jobApplications:getById' ? job : undefined) as never);
    render(<CandidaturaDetailSheet jobId={'j1' as Id<'jobApplications'>} open onOpenChange={() => {}} />);

    const fit = screen.getByTestId('job-fit');
    expect(isBefore(fit, screen.getByText('fields.status'))).toBe(true);
    expect(isBefore(fit, screen.getByTestId('tracking'))).toBe(true);
    expect(isBefore(fit, screen.getByTestId('progress'))).toBe(true);
  });

  describe('failures and dismissal', () => {
    const mutations = {
      'jobApplications:update': vi.fn(),
      'jobApplications:updateStatus': vi.fn(),
      'jobApplications:remove': vi.fn(),
    };

    beforeEach(() => {
      for (const mutation of Object.values(mutations)) mutation.mockReset().mockResolvedValue(undefined);
      mockUseMutation.mockImplementation(
        ((ref: unknown) => mutations[getFunctionName(ref as never) as keyof typeof mutations] ?? vi.fn()) as never,
      );
      mockUseQuery.mockImplementation(((ref: unknown) =>
        getFunctionName(ref as never) === 'jobApplications:getById' ? job : undefined) as never);
    });

    it('makes the dialog only the panel, so a tap on the backdrop beside it closes the sheet on phones', () => {
      render(<CandidaturaDetailSheet jobId={'j1' as Id<'jobApplications'>} open onOpenChange={() => {}} />);
      const dialog = screen.getByRole('dialog');
      expect(dialog).toHaveClass('max-w-2xl', 'max-h-[85vh]');
      expect(dialog).not.toHaveClass('inset-0');
    });

    it('keeps the edit form open and shows an alert when saving fails', async () => {
      const user = userEvent.setup();
      mutations['jobApplications:update'].mockRejectedValueOnce(new Error('boom'));
      render(<CandidaturaDetailSheet jobId={'j1' as Id<'jobApplications'>} open onOpenChange={() => {}} />);

      await user.click(screen.getByRole('button', { name: 'editJob' }));
      await user.click(screen.getByRole('button', { name: 'saveJob' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('saveError');
      expect(screen.getByRole('textbox', { name: 'fields.company' })).toHaveValue('Glovo');
    });

    it('deletes once and opens the next application without the delete question', async () => {
      const user = userEvent.setup();
      let finish = () => {};
      mutations['jobApplications:remove'].mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
      const onOpenChange = vi.fn();
      const sheet = (id: string) => (
        <CandidaturaDetailSheet jobId={id as Id<'jobApplications'>} open onOpenChange={onOpenChange} />
      );
      const { rerender } = render(sheet('j1'));

      await user.click(screen.getByRole('button', { name: 'deleteTitle' }));
      await user.dblClick(screen.getByRole('button', { name: 'deleteJob' }));
      expect(mutations['jobApplications:remove']).toHaveBeenCalledTimes(1);

      finish();
      await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
      rerender(sheet('j2'));
      expect(screen.queryByRole('group', { name: 'confirmDelete' })).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'editJob' })).toBeInTheDocument();
    });

    it('leaves another application alone when a slow delete ends', async () => {
      const user = userEvent.setup();
      let finish = () => {};
      mutations['jobApplications:remove'].mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)));
      const onOpenChange = vi.fn();
      const sheet = (id: string) => (
        <CandidaturaDetailSheet jobId={id as Id<'jobApplications'>} open onOpenChange={onOpenChange} />
      );
      const { rerender } = render(sheet('j1'));
      await user.click(screen.getByRole('button', { name: 'deleteTitle' }));
      await user.click(screen.getByRole('button', { name: 'deleteJob' }));
      await user.click(screen.getByRole('button', { name: 'close' }));
      onOpenChange.mockClear();

      rerender(sheet('j2'));
      await user.click(screen.getByRole('button', { name: 'editJob' }));
      await act(async () => finish());
      expect(onOpenChange).not.toHaveBeenCalled();
      expect(screen.getByRole('textbox', { name: 'fields.company' })).toBeInTheDocument();
    });

    it('stays open with an alert when deleting fails', async () => {
      const user = userEvent.setup();
      const onOpenChange = vi.fn();
      mutations['jobApplications:remove'].mockRejectedValueOnce(new Error('boom'));
      render(<CandidaturaDetailSheet jobId={'j1' as Id<'jobApplications'>} open onOpenChange={onOpenChange} />);

      await user.click(screen.getByRole('button', { name: 'deleteTitle' }));
      // Asked inside the sheet: a second dialog never opens over it.
      expect(screen.getAllByRole('dialog')).toHaveLength(1);
      const question = screen.getByRole('group', { name: 'confirmDelete' });
      expect(within(question).getByRole('button', { name: 'cancel' })).toHaveFocus();
      await user.click(within(question).getByRole('button', { name: 'cancel' }));
      expect(mutations['jobApplications:remove']).not.toHaveBeenCalled();
      expect(screen.getByRole('button', { name: 'deleteTitle' })).toHaveFocus();

      await user.click(screen.getByRole('button', { name: 'deleteTitle' }));
      await user.click(screen.getByRole('button', { name: 'deleteJob' }));

      await waitFor(() => expect(mutations['jobApplications:remove']).toHaveBeenCalled());
      expect(await screen.findByRole('alert')).toHaveTextContent('deleteError');
      expect(onOpenChange).not.toHaveBeenCalledWith(false);
    });
  });
});

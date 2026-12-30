import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ConvexError } from 'convex/values';
import { JOB_APPLICATION_VALIDATION_ERROR } from '../../../../convex/lib/jobApplicationValidation';

const createJob = vi.fn();
const reportError = vi.fn();

vi.mock('convex/react', () => ({
  useMutation: (reference: string) => {
    if (reference === 'jobApplications:create') return createJob;
    throw new Error(`Unexpected mutation: ${reference}`);
  },
}));

vi.mock('../../../../convex/_generated/api', () => ({
  api: { jobApplications: { create: 'jobApplications:create' } },
}));
vi.mock('@/hooks/use-error-reporter', () => ({ useErrorReporter: () => reportError }));

vi.mock('@/hooks/use-ai-job', () => ({
  useAiJob: () => ({
    isCompleted: false,
    isFailed: false,
    data: null,
  }),
}));

import { AddFirstJobStep } from '@/app/[locale]/(app)/onboarding/_components/add-first-job-step';

describe('AddFirstJobStep', () => {
  beforeEach(() => {
    createJob.mockReset();
    reportError.mockReset();
  });

  it('keeps the step open and reports failure when the job cannot be saved', async () => {
    const user = userEvent.setup();
    const dispatch = vi.fn();
    createJob.mockRejectedValueOnce(new Error('storage unavailable'));

    render(<AddFirstJobStep dispatch={dispatch} />);

    await user.type(screen.getByPlaceholderText('companyPlaceholder'), 'Example Co');
    await user.type(screen.getByPlaceholderText('rolePlaceholder'), 'Engineer');
    await user.click(screen.getByRole('button', { name: 'submit' }));

    await waitFor(() => {
      expect(dispatch).toHaveBeenCalledWith({ type: 'JOB_ADD_FAILED' });
    });
    expect(dispatch).not.toHaveBeenCalledWith({ type: 'JOB_ADDED' });
    expect(screen.getByRole('alert')).toHaveTextContent('submitError');
    expect(screen.getByRole('button', { name: 'submit' })).toBeEnabled();
    expect(reportError).toHaveBeenCalledWith(expect.objectContaining({ phase: 'job_create' }));
  });

  // Same rule as the tracker's form: a refused field is named, not reported.
  it('names the field the server refuses instead of a generic failure', async () => {
    const user = userEvent.setup();
    const dispatch = vi.fn();
    createJob.mockRejectedValueOnce(
      new ConvexError({ code: JOB_APPLICATION_VALIDATION_ERROR, field: 'company', reason: 'TOO_LONG' }),
    );

    render(<AddFirstJobStep dispatch={dispatch} />);

    await user.type(screen.getByRole('textbox', { name: 'company' }), 'Example Co');
    await user.type(screen.getByRole('textbox', { name: 'role' }), 'Engineer');
    await user.click(screen.getByRole('button', { name: 'submit' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('createError.tooLong');
    expect(screen.getByRole('textbox', { name: 'company' })).toHaveAttribute('aria-invalid', 'true');
    expect(dispatch).toHaveBeenCalledWith({ type: 'JOB_ADD_FAILED' });
    expect(reportError).not.toHaveBeenCalled();
  });

  it('saves the trimmed first application as saved', async () => {
    const user = userEvent.setup();
    const dispatch = vi.fn();
    createJob.mockResolvedValueOnce('j1');

    render(<AddFirstJobStep dispatch={dispatch} />);

    await user.type(screen.getByRole('textbox', { name: 'company' }), '  Example Co ');
    await user.type(screen.getByRole('textbox', { name: 'role' }), 'Engineer');
    await user.click(screen.getByRole('button', { name: 'submit' }));

    await waitFor(() => expect(dispatch).toHaveBeenCalledWith({ type: 'JOB_ADDED' }));
    expect(createJob).toHaveBeenCalledWith(
      expect.objectContaining({ company: 'Example Co', role: 'Engineer', status: 'saved', url: undefined }),
    );
  });

  it('allows retrying after a failed save', async () => {
    const user = userEvent.setup();
    const dispatch = vi.fn();
    createJob.mockRejectedValueOnce(new Error('storage unavailable')).mockResolvedValueOnce(undefined);

    render(<AddFirstJobStep dispatch={dispatch} />);

    await user.type(screen.getByPlaceholderText('companyPlaceholder'), 'Example Co');
    await user.type(screen.getByPlaceholderText('rolePlaceholder'), 'Engineer');
    await user.click(screen.getByRole('button', { name: 'submit' }));
    await screen.findByText('submitError');
    await user.click(screen.getByRole('button', { name: 'submit' }));

    await waitFor(() => expect(dispatch).toHaveBeenCalledWith({ type: 'JOB_ADDED' }));
    expect(createJob).toHaveBeenCalledTimes(2);
  });

  it('prevents skipping while the job save is pending', async () => {
    const user = userEvent.setup();
    const dispatch = vi.fn();
    let resolveCreateJob: (() => void) | undefined;
    createJob.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveCreateJob = resolve;
        }),
    );

    render(<AddFirstJobStep dispatch={dispatch} />);

    await user.type(screen.getByPlaceholderText('companyPlaceholder'), 'Example Co');
    await user.type(screen.getByPlaceholderText('rolePlaceholder'), 'Engineer');
    await user.click(screen.getByRole('button', { name: 'submit' }));

    const skipButton = screen.getByRole('button', { name: 'skip' });
    expect(skipButton).toBeDisabled();
    await user.click(skipButton);
    expect(dispatch).not.toHaveBeenCalledWith({ type: 'SKIP_JOB' });

    await act(async () => resolveCreateJob?.());
    await waitFor(() => expect(dispatch).toHaveBeenCalledWith({ type: 'JOB_ADDED' }));
  });
});

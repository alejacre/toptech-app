import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getFunctionName } from 'convex/server';
import { mockUseMutation } from '../../../mocks/convex';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useFormatter: () => ({ dateTime: (ts: number) => `d${ts}` }),
}));

import {
  ApplicationProgressSection,
  fromDateInput,
  toDateInput,
} from '@/components/applications/application-progress-section';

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
  _id: 'j1',
  company: 'Glovo',
  role: 'FE',
  status: 'applied',
  appliedAt: new Date(2026, 8, 30).getTime(),
  interviewDates: [5_000],
  statusHistory: [
    { status: 'saved', at: 1_000 },
    { status: 'applied', at: 2_000 },
  ],
  createdAt: 1,
  updatedAt: 1,
} as never;

describe('ApplicationProgressSection', () => {
  it('round-trips local date inputs', () => {
    const ts = new Date(2026, 9, 10, 9, 30).getTime();
    expect(toDateInput(ts)).toBe('2026-10-10');
    expect(toDateInput(ts, true)).toBe('2026-10-10T09:30');
    expect(fromDateInput('2026-10-10T09:30')).toBe(ts);
    expect(fromDateInput('')).toBeNull();
  });

  it('shows the applied date, interviews and the status history newest first', () => {
    render(<ApplicationProgressSection job={job} />);
    expect(screen.getByLabelText('appliedAt')).toHaveValue('2026-09-30');
    expect(screen.getByText('d5000')).toBeInTheDocument();
    const history = screen.getAllByRole('listitem').map((item) => item.textContent);
    expect(history.slice(-2)).toEqual(['appliedd2000', 'savedd1000']);
  });

  it('adds and removes interview dates through the mutation', async () => {
    const user = userEvent.setup();
    render(<ApplicationProgressSection job={job} />);
    await user.type(screen.getByLabelText('newInterview'), '2026-10-12T10:00');
    await user.click(screen.getByRole('button', { name: 'addInterview' }));
    expect(calls['jobApplications:setInterviewDates']).toHaveBeenCalledWith({
      id: 'j1',
      dates: [5_000, new Date(2026, 9, 12, 10, 0).getTime()],
    });
    await user.click(screen.getByRole('button', { name: 'removeInterview' }));
    expect(calls['jobApplications:setInterviewDates']).toHaveBeenLastCalledWith({ id: 'j1', dates: [] });
  });

  it('records the offer outcome', async () => {
    const user = userEvent.setup();
    render(<ApplicationProgressSection job={{ ...(job as object), status: 'offer' } as never} />);
    await user.click(screen.getByRole('radio', { name: 'outcomes.accepted' }));
    expect(calls['jobApplications:updateStatus']).toHaveBeenCalledWith({
      id: 'j1',
      status: 'offer',
      offerOutcome: 'accepted',
    });
  });
});

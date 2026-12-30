import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getFunctionName } from 'convex/server';
import { mockUseMutation } from '../../../mocks/convex';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, params?: Record<string, unknown>) =>
    params ? `${key}${JSON.stringify(params)}` : key,
  useFormatter: () => ({ dateTime: (ts: number) => `d${ts}` }),
}));

import { ApplicationTrackingSection } from '@/components/applications/application-tracking-section';

const DAY = 24 * 60 * 60 * 1000;

const calls: Record<string, ReturnType<typeof vi.fn>> = {};
beforeEach(() => {
  for (const key of Object.keys(calls)) delete calls[key];
  mockUseMutation.mockImplementation(((ref: unknown) => {
    const name = getFunctionName(ref as never);
    calls[name] ??= vi.fn(() => Promise.resolve(null));
    return calls[name];
  }) as never);
});

const base = { _id: 'j1', company: 'Glovo', role: 'FE', status: 'applied', createdAt: 1, updatedAt: 1 };

describe('ApplicationTrackingSection', () => {
  it('shows channel, referrer, contact, days since the last interaction and the next action', () => {
    const due = new Date(2030, 9, 28).getTime();
    render(
      <ApplicationTrackingSection
        job={
          {
            ...base,
            channel: 'headhunter',
            referredBy: 'Ana López',
            contact: { name: 'Marta Ruiz', role: 'Tech Recruiter', linkedinUrl: 'https://www.linkedin.com/in/marta' },
            lastInteractionAt: Date.now() - 7 * DAY,
            nextAction: 'Entregar la prueba técnica',
            nextActionDueAt: due,
          } as never
        }
      />,
    );

    expect(screen.getByText('channels.headhunter')).toBeInTheDocument();
    expect(screen.getByText('Ana López')).toBeInTheDocument();
    expect(screen.getByText('Marta Ruiz, Tech Recruiter')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'linkedin' })).toHaveAttribute('href', 'https://www.linkedin.com/in/marta');
    expect(screen.getByText('daysAgo{"count":7}')).toBeInTheDocument();
    expect(screen.getByText('Entregar la prueba técnica')).toBeInTheDocument();
    expect(screen.getByText(`dueOn{"date":"d${due}"}`)).toBeInTheDocument();
  });

  it('marks an overdue next action', () => {
    render(
      <ApplicationTrackingSection
        job={{ ...base, nextAction: 'Llamar', nextActionDueAt: Date.now() - 3 * DAY } as never}
      />,
    );
    expect(screen.getByText('overdue')).toBeInTheDocument();
  });

  it('shows who closed it and why on a closed application', () => {
    render(
      <ApplicationTrackingSection
        job={{ ...base, status: 'rejected', closeReason: 'Salario bajo', closedBy: 'me' } as never}
      />,
    );
    expect(screen.getByText('closedBy.me')).toBeInTheDocument();
    expect(screen.getByText('Salario bajo')).toBeInTheDocument();
  });

  it('invites to fill the tracking fields when there are none', () => {
    render(<ApplicationTrackingSection job={base as never} />);
    expect(screen.getByText('empty')).toBeInTheDocument();
  });

  it('saves edited fields and clears the ones emptied', async () => {
    const user = userEvent.setup();
    render(
      <ApplicationTrackingSection
        job={{ ...base, referredBy: 'Ana', nextAction: 'Llamar', contact: { name: 'Marta' } } as never}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'edit' }));
    await user.selectOptions(screen.getByLabelText('channel'), 'referral');
    await user.clear(screen.getByLabelText('referredBy'));
    await user.type(screen.getByLabelText('contactRole'), 'Recruiter');
    await user.clear(screen.getByLabelText('nextAction'));
    await user.type(screen.getByLabelText('nextAction'), 'Enviar portfolio');
    await user.type(screen.getByLabelText('nextActionDueAt'), '2030-10-28');
    await user.click(screen.getByRole('button', { name: 'save' }));

    expect(calls['jobApplications:update']).toHaveBeenCalledWith({
      id: 'j1',
      channel: 'referral',
      contact: { name: 'Marta', role: 'Recruiter', linkedinUrl: '' },
      nextAction: 'Enviar portfolio',
      nextActionDueAt: new Date(2030, 9, 28).getTime(),
      clear: ['referredBy'],
    });
  });

  it('does not overwrite a field another client changed while the form was open', async () => {
    const user = userEvent.setup();
    const job = { ...base, nextAction: 'A' };
    const { rerender } = render(<ApplicationTrackingSection job={job as never} />);
    await user.click(screen.getByRole('button', { name: 'edit' }));
    rerender(<ApplicationTrackingSection job={{ ...job, nextAction: 'B' } as never} />);
    await user.selectOptions(screen.getByLabelText('channel'), 'headhunter');
    await user.click(screen.getByRole('button', { name: 'save' }));

    expect(calls['jobApplications:update']).toHaveBeenCalledWith({ id: 'j1', channel: 'headhunter' });
  });

  it('only shows the close fields for a closed application', async () => {
    const user = userEvent.setup();
    render(<ApplicationTrackingSection job={base as never} />);
    await user.click(screen.getByRole('button', { name: 'edit' }));
    expect(screen.queryByLabelText('closeReason')).not.toBeInTheDocument();
  });
});

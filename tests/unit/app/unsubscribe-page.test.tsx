import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockUseMutation } from '../../mocks/convex';

const mocks = vi.hoisted(() => ({ searchParams: new URLSearchParams(), unsubscribe: vi.fn() }));
vi.mock('next/navigation', () => ({ useSearchParams: () => mocks.searchParams }));
vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

import UnsubscribePage from '@/app/[locale]/(public)/unsubscribe/page';

describe('Unsubscribe page', () => {
  beforeEach(() => {
    mocks.unsubscribe.mockReset();
    mocks.unsubscribe.mockResolvedValue({ success: true, email: 'ana@test.com', scope: 'jobSearch' });
    mockUseMutation.mockReturnValue(mocks.unsubscribe);
  });

  it('does nothing on open: a mail scanner loading the link must not unsubscribe anyone', async () => {
    mocks.searchParams = new URLSearchParams('token=abc');
    render(<UnsubscribePage />);

    expect(await screen.findByRole('button', { name: 'confirmButton' })).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mocks.unsubscribe).not.toHaveBeenCalled();
  });

  it('unsubscribes once the person confirms', async () => {
    const user = userEvent.setup();
    mocks.searchParams = new URLSearchParams('token=abc');
    render(<UnsubscribePage />);

    await user.click(await screen.findByRole('button', { name: 'confirmButton' }));

    expect(mocks.unsubscribe).toHaveBeenCalledTimes(1);
    expect(mocks.unsubscribe).toHaveBeenCalledWith({ token: 'abc' });
    expect(await screen.findByText('successReminders')).toBeInTheDocument();
  });

  it('shows the invalid-link error without a token', () => {
    mocks.searchParams = new URLSearchParams();
    render(<UnsubscribePage />);

    expect(screen.getByText('invalidLink')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'confirmButton' })).not.toBeInTheDocument();
  });
});

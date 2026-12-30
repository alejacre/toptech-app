import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

// Namespaced keys show which message each piece of copy comes from.
vi.mock('next-intl', () => ({
  useTranslations: (namespace: string) => (key: string) => `${namespace}.${key}`,
  useLocale: () => 'es',
}));

vi.mock('framer-motion', () => ({
  m: { div: ({ children }: React.PropsWithChildren) => <div>{children}</div> },
  AnimatePresence: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));

import { PastSessions } from '@/components/shared/past-sessions';
import { HistorySheetButton } from '@/components/shared/history-sheet-button';

const now = Date.now();

describe('PastSessions', () => {
  it('shows a roast level in the user language, not the stored value', () => {
    render(<PastSessions toolType="cv" sessions={[{ id: 'r1', createdAt: now, brutalityLevel: 'honest' }]} />);

    expect(screen.getByText('formOptions.brutality.honest')).toBeInTheDocument();
    expect(screen.queryByText('Honest')).not.toBeInTheDocument();
  });

  it('links a saved result, and leaves a cover letter (no page of its own) as plain text', () => {
    const { rerender } = render(
      <PastSessions toolType="cv" sessions={[{ id: 'r1', createdAt: now, brutalityLevel: 'honest' }]} />,
    );
    expect(screen.getByRole('link')).toHaveAttribute('href', '/cv-roast/r1');

    rerender(
      <PastSessions toolType="coverLetter" sessions={[{ id: 'c1', createdAt: now, company: 'Acme', role: 'Dev' }]} />,
    );
    expect(screen.getByText('Dev, Acme')).toBeInTheDocument();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});

describe('HistorySheetButton', () => {
  it.each([
    ['cv', 'tools.common.pastSessions.title', 'tools.common.pastSessions.empty'],
    ['coverLetter', 'tools.common.pastSessions.coverLetter.title', 'tools.common.pastSessions.coverLetter.empty'],
  ] as const)('uses the %s history copy', async (featureKey, title, empty) => {
    const user = userEvent.setup();
    render(<HistorySheetButton featureKey={featureKey} />);

    await user.click(screen.getByRole('button', { name: 'tools.common.pastSessions.button' }));

    expect(screen.getByRole('dialog', { name: title })).toBeInTheDocument();
    expect(screen.getByText(empty)).toBeInTheDocument();
  });
});

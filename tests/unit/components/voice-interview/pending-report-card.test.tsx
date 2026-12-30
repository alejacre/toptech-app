import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, unknown>) =>
    values ? `${key}:${JSON.stringify(values)}` : key,
  useLocale: () => 'es',
}));

import { PendingReportCard } from '@/components/voice-interview/pending-report-card';

describe('PendingReportCard', () => {
  it('names the company and role and prepares the report for that session', () => {
    const onPrepare = vi.fn();
    render(<PendingReportCard pending={{ sessionId: 's1', company: 'amazon', role: 'PM' }} onPrepare={onPrepare} />);
    expect(screen.getByText('pending.title:{"company":"Amazon","role":"PM"}')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'pending.prepare' }));
    expect(onPrepare).toHaveBeenCalledWith('s1');
  });

  it('uses the typed company name, or no company for a general interview', () => {
    const { rerender } = render(
      <PendingReportCard
        pending={{ sessionId: 's1', company: 'general', companyName: 'Glovo', role: 'PM' }}
        onPrepare={vi.fn()}
      />,
    );
    expect(screen.getByText('pending.title:{"company":"Glovo","role":"PM"}')).toBeTruthy();
    rerender(<PendingReportCard pending={{ sessionId: 's1', company: 'general', role: 'PM' }} onPrepare={vi.fn()} />);
    expect(screen.getByText('pending.titleNoCompany:{"role":"PM"}')).toBeTruthy();
  });
});

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { SalaryFormData } from '@/lib/types';

import { SalaryWizard } from '@/app/[locale]/(app)/salary/_components/salary-wizard';

const formData: SalaryFormData = {
  role: 'Backend Engineer',
  companyOrSector: '',
  location: '',
  yearsExperience: '7',
  level: 'senior',
  workMode: 'hybrid',
  countryCode: 'ES',
  currencyCode: 'EUR',
  payPeriod: 'annual',
  locale: 'es',
};

describe('SalaryWizard', () => {
  it('keeps the authoritative market in basics and moves optional location to details', async () => {
    const user = userEvent.setup();

    render(
      <SalaryWizard
        formData={formData}
        onFieldChange={vi.fn()}
        privacyConsent={false}
        onPrivacyConsentChange={vi.fn()}
        onSubmit={vi.fn()}
        isFormValid
        ctaLabel="analyze"
      />,
    );

    expect(screen.getByRole('button', { name: 'ES' })).toHaveAttribute('id', 'salary-market');
    // Each visible label names its own field (the audit found "Rol" with no associated label).
    expect(screen.getByLabelText(/form\.roleLabel/)).toHaveAttribute('id', 'salary-role');
    expect(screen.queryByPlaceholderText('form.locationPlaceholder')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'continue' })).toHaveClass('sm:w-auto');

    await user.click(screen.getByRole('button', { name: 'continue' }));
    await user.click(screen.getByRole('button', { name: 'continue' }));

    expect(screen.getByPlaceholderText('form.locationPlaceholder')).toHaveAttribute('id', 'salary-location');
    expect(screen.getByLabelText(/form\.locationLabel/)).toHaveAttribute('id', 'salary-location');
    expect(screen.getByLabelText(/form\.companyLabel/)).toHaveAttribute('id', 'salary-company');
    expect(screen.getByText('form.locationHint')).toBeInTheDocument();
    expect(screen.getAllByText('optional').length).toBeGreaterThan(0);
  });
});

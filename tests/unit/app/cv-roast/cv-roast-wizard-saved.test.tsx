import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CvRoastWizard } from '@/app/[locale]/(app)/cv-roast/_components/cv-roast-wizard';

function renderWizard(overrides: Partial<React.ComponentProps<typeof CvRoastWizard>> = {}) {
  const props: React.ComponentProps<typeof CvRoastWizard> = {
    file: null,
    onFileSelect: vi.fn(),
    onFileClear: vi.fn(),
    brutalityLevel: 'brutal',
    onBrutalityChange: vi.fn(),
    targetRole: '',
    onTargetRoleChange: vi.fn(),
    privacyConsent: false,
    onPrivacyConsentChange: vi.fn(),
    onSubmit: vi.fn(),
    isFormValid: false,
    error: null,
    ctaLabel: 'cta',
    ...overrides,
  };
  return { ...render(<CvRoastWizard {...props} />), props };
}

describe('CvRoastWizard with a saved Mi CV', () => {
  it('offers the saved CV next to the upload and selects it', async () => {
    const onUseSavedResume = vi.fn();
    const user = userEvent.setup();
    renderWizard({ savedResumeTitle: 'Mi CV 2026', onUseSavedResume });

    await user.click(screen.getByRole('button', { name: 'useSaved' }));
    expect(onUseSavedResume).toHaveBeenCalledTimes(1);
  });

  it('treats the saved CV as a completed upload step', () => {
    renderWizard({ savedResumeTitle: 'Mi CV 2026', usingSavedResume: true, onUseSavedResume: vi.fn() });
    // The wizard moves on to the configuration step and shows the CV as a pill.
    expect(screen.getByRole('textbox')).toHaveAttribute('id', 'target-role');
    expect(screen.getByText('Mi CV 2026')).toBeInTheDocument();
  });

  it('shows no saved option without a saved CV', () => {
    renderWizard();
    expect(screen.queryByRole('button', { name: 'useSaved' })).not.toBeInTheDocument();
  });
});

describe('CvRoastWizard without a separate config step', () => {
  it('shows level, target role, consent and the submit button right after the upload', () => {
    renderWizard({ usingSavedResume: true, savedResumeTitle: 'Mi CV 2026' });

    expect(screen.queryByRole('button', { name: 'continue' })).not.toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveAttribute('id', 'target-role');
    expect(screen.getAllByRole('button', { name: 'cta' }).length).toBeGreaterThan(0);
    // Its own step bar: 2 steps, on the second.
    expect(screen.getByText('steps.analyze')).toBeInTheDocument();
  });
});

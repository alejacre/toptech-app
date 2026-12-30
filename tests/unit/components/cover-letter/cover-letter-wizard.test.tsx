import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { CoverLetterWizard } from '@/app/[locale]/(app)/cover-letter/_components/cover-letter-wizard';

const props = {
  recentRoasts: [{ id: 'r1', title: 'Backend CV' }],
  myJobs: [],
  selectedRoastId: null,
  onRoastIdChange: vi.fn(),
  selectedJobId: null,
  onJobIdChange: vi.fn(),
  hasJobApp: false,
  company: '',
  onCompanyChange: vi.fn(),
  role: '',
  onRoleChange: vi.fn(),
  tone: 'professional' as const,
  onToneChange: vi.fn(),
  jobDescription: '',
  onJobDescriptionChange: vi.fn(),
  cvContent: '',
  onCvContentChange: vi.fn(),
  privacyConsent: false,
  onPrivacyConsentChange: vi.fn(),
  onSubmit: vi.fn(),
  isFormValid: false,
  loading: false,
  ctaLabel: 'generate',
  loadingLabel: 'generating',
};

describe('CoverLetterWizard CV picker', () => {
  it('asks to pick a CV when none is in use', () => {
    render(<CoverLetterWizard {...props} />);
    expect(screen.getByLabelText(/form\.pickCv/)).toHaveDisplayValue('form.pickCvPlaceholder');
  });

  it('says the saved Mi CV is in use instead of showing an empty picker', () => {
    render(<CoverLetterWizard {...props} cvContent="Mi CV text" savedResumeInUse />);
    expect(screen.getByLabelText(/form\.pickCv/)).toHaveDisplayValue('form.pickCvSavedResume');
  });
});

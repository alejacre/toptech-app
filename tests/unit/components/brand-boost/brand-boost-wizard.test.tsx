import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import es from '../../../../messages/es.json';
import en from '../../../../messages/en.json';
import fr from '../../../../messages/fr.json';
import it_ from '../../../../messages/it.json';

import { BrandBoostWizard } from '@/app/[locale]/(app)/brand-boost/_components/brand-boost-wizard';

const props = {
  uploadMode: null,
  onModeChange: vi.fn(),
  pdfFile: null,
  onPDFSelect: vi.fn(),
  onPDFClear: vi.fn(),
  screenshotFile: null,
  screenshotPreview: null,
  onScreenshotSelect: vi.fn(),
  onScreenshotClear: vi.fn(),
  profileScreenshots: [],
  onAddProfileScreenshot: vi.fn(),
  onRemoveProfileScreenshot: vi.fn(),
  targetRole: '',
  onTargetRoleChange: vi.fn(),
  privacyConsent: false,
  onPrivacyConsentChange: vi.fn(),
  onSubmit: vi.fn(),
  isFormValid: false,
  loading: false,
  error: null,
};

describe('BrandBoostWizard empty state', () => {
  // The page's own line says what to upload and what comes back, so the wizard opens on the choice.
  it('offers the two uploads under a page line that names LinkedIn in every language', () => {
    render(<BrandBoostWizard {...props} />);
    expect(screen.getByRole('button', { name: 'modes.pdf.label' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'modes.screenshots.label' })).toBeInTheDocument();
    for (const [locale, messages] of Object.entries({ es, en, fr, it: it_ })) {
      expect(messages.features.personalBrand.subtitle, locale).toMatch(/LinkedIn/);
    }
  });
});

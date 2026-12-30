import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PDF_REQUESTS } from '../../../helpers/pdf-fixtures';

const mockUseEntitlements = vi.fn();
const mockDownloadPdf = vi.fn();
const mockUsePdfDownload = vi.fn();

vi.mock('@/hooks/use-entitlements', () => ({
  useEntitlements: () => mockUseEntitlements(),
}));

vi.mock('@/lib/pdf/use-pdf-download', () => ({
  usePdfDownload: () => mockUsePdfDownload(),
}));

import { DownloadPdfButton } from '@/components/shared/download-pdf-button';

describe('DownloadPdfButton', () => {
  beforeEach(() => {
    mockUseEntitlements.mockReturnValue({ planCode: 'pro_3m_150' });
    mockUsePdfDownload.mockReturnValue({
      downloadPdf: mockDownloadPdf,
      isGenerating: false,
      errorCode: null,
    });
  });

  it('keeps the client upgrade CTA for free users as a UX hint', () => {
    mockUseEntitlements.mockReturnValue({ planCode: 'free' });

    render(<DownloadPdfButton {...PDF_REQUESTS.coverLetter} />);

    expect(screen.getByRole('link', { name: /upgradeCta/ })).toHaveAttribute('href', '/pricing');
    expect(screen.queryByRole('button', { name: /download/ })).not.toBeInTheDocument();
  });

  it('passes the complete data descriptor to the server download hook', () => {
    render(<DownloadPdfButton {...PDF_REQUESTS.salary} />);

    fireEvent.click(screen.getByRole('button', { name: /download/ }));

    expect(mockDownloadPdf).toHaveBeenCalledWith(PDF_REQUESTS.salary);
  });

  it('surfaces route failures through localized translation keys', () => {
    mockUsePdfDownload.mockReturnValue({
      downloadPdf: mockDownloadPdf,
      isGenerating: false,
      errorCode: 'blocked',
    });

    render(<DownloadPdfButton {...PDF_REQUESTS.cvRoast} />);

    expect(screen.getByRole('alert')).toHaveTextContent('errors.blocked');
  });

  it('disables the button while the server is generating the PDF', () => {
    mockUsePdfDownload.mockReturnValue({
      downloadPdf: mockDownloadPdf,
      isGenerating: true,
      errorCode: null,
    });

    render(<DownloadPdfButton {...PDF_REQUESTS.mockInterview} />);

    expect(screen.getByRole('button', { name: /generating/ })).toBeDisabled();
  });
});

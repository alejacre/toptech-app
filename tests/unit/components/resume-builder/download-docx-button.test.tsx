import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PDF_REQUESTS } from '../../../helpers/pdf-fixtures';

const mockBuild = vi.fn();
vi.mock('@/lib/resume/docx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/resume/docx')>()),
  buildResumeDocx: (...args: unknown[]) => mockBuild(...args),
}));

import { DownloadDocxButton } from '@/app/[locale]/(app)/resume-builder/_components/download-docx-button';

const content = PDF_REQUESTS.resumeDocument.payload.result;

describe('DownloadDocxButton', () => {
  const clicks: string[] = [];

  beforeEach(() => {
    clicks.length = 0;
    mockBuild.mockReset().mockResolvedValue(new Blob(['docx']));
    // Spy on the two statics only: the module loader needs the real URL class
    // to resolve the DOCX builder's dynamic import.
    URL.createObjectURL ??= () => '';
    URL.revokeObjectURL ??= () => {};
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:cv');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      clicks.push(this.download);
    });
  });

  it('builds the DOCX from the document in the page and hands it to the browser', async () => {
    const onDownloaded = vi.fn();
    render(<DownloadDocxButton content={content} title="CV general" locale="en" onDownloaded={onDownloaded} />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /docx/ }));
    });

    // The DOCX module (and jszip) loads on the click, so the build lands a tick later.
    await waitFor(() => expect(clicks).toEqual(['cv-Ada-Lovelace.docx']));
    expect(mockBuild).toHaveBeenCalledWith(content, { title: 'CV general', locale: 'en' });
    expect(onDownloaded).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('reports a failed build instead of downloading nothing silently', async () => {
    mockBuild.mockRejectedValueOnce(new Error('zip failed'));
    render(<DownloadDocxButton content={content} title="CV general" locale="en" />);

    fireEvent.click(screen.getByRole('button', { name: /docx/ }));

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('docxFailed'));
    expect(clicks).toEqual([]);
  });
});

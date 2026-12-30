import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { compressImage } from '@/lib/utils/image-compression';
import { ScreenshotUpload } from '@/components/feedback/screenshot-upload';

// jsdom cannot decode images, so compression is stubbed; validation stays real.
vi.mock('@/lib/utils/image-compression', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/utils/image-compression')>()),
  compressImage: vi.fn(),
}));

function file(name: string, type: string, size = 1024): File {
  const value = new File(['x'], name, { type });
  Object.defineProperty(value, 'size', { value: size });
  return value;
}

function renderUpload() {
  const onAdd = vi.fn();
  render(<ScreenshotUpload screenshots={[]} onAdd={onAdd} onRemove={vi.fn()} />);
  return { onAdd, input: screen.getByLabelText('uploadScreenshot') };
}

describe('ScreenshotUpload', () => {
  // The picker's `accept` is only a hint: drag and drop, paste or "All files" still deliver anything.
  const user = () => userEvent.setup({ applyAccept: false });

  it.each([
    ['an SVG', file('logo.svg', 'image/svg+xml'), 'invalidFile'],
    ['an image over 5 MB', file('shot.png', 'image/png', 5 * 1024 * 1024 + 1), 'tooLarge'],
  ])('rejects %s with copy from the active locale', async (_case, chosen, message) => {
    const { onAdd, input } = renderUpload();

    await user().upload(input, chosen);

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByText(/imágenes|demasiado/i)).not.toBeInTheDocument();
    expect(compressImage).not.toHaveBeenCalled();
    expect(onAdd).not.toHaveBeenCalled();
  });

  it('explains a failed compression without adding the screenshot', async () => {
    vi.mocked(compressImage).mockRejectedValueOnce(new Error('CANVAS_UNAVAILABLE'));
    const { onAdd, input } = renderUpload();

    await user().upload(input, file('shot.png', 'image/png'));

    expect(await screen.findByText('processingError')).toBeInTheDocument();
    expect(onAdd).not.toHaveBeenCalled();
  });
});

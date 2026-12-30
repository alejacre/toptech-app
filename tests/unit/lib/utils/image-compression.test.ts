import { afterEach, describe, expect, it, vi } from 'vitest';
import { compressImage, validateImageFile } from '@/lib/utils/image-compression';

const MiB = 1024 * 1024;

function file(type: string, size = 1024): File {
  const value = new File(['x'], 'shot', { type });
  Object.defineProperty(value, 'size', { value: size });
  return value;
}

describe('validateImageFile', () => {
  it.each([
    ['a GIF', file('image/gif'), { valid: true }],
    ['an SVG', file('image/svg+xml'), { valid: false, reason: 'type' }],
    ['exactly 5 MiB', file('image/png', 5 * MiB), { valid: true }],
    ['one byte over 5 MiB', file('image/png', 5 * MiB + 1), { valid: false, reason: 'size' }],
  ])('judges %s', (_case, candidate, expected) => {
    expect(validateImageFile(candidate)).toMatchObject(expected);
  });
});

describe('compressImage', () => {
  // jsdom cannot decode or paint images: the decoded size and the 2D context are stubbed.
  function stubBrowser(natural: { width: number; height: number }, context: 'available' | 'unavailable' = 'available') {
    class DecodedImage {
      width = natural.width;
      height = natural.height;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_dataUrl: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', DecodedImage);
    const ctx = { fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn() };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      (context === 'available' ? ctx : null) as unknown as RenderingContext,
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,AAAA');
    return ctx;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ['a wide image to 1200 px wide', { width: 2400, height: 1200 }, { width: 1200, height: 600 }],
    ['a tall image to 1200 px high', { width: 1000, height: 3000 }, { width: 400, height: 1200 }],
    ['a small image unchanged', { width: 800, height: 600 }, { width: 800, height: 600 }],
  ])('scales %s on a white background', async (_case, natural, expected) => {
    const ctx = stubBrowser(natural);

    const result = await compressImage(file('image/png', 4096));

    expect(result).toMatchObject({ ...expected, base64: 'data:image/jpeg;base64,AAAA', originalSize: 4096 });
    expect(ctx.fillStyle).toBe('#FFFFFF');
    expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, expected.width, expected.height);
    expect(ctx.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, expected.width, expected.height);
  });

  it('rejects with CANVAS_UNAVAILABLE when the browser has no 2D canvas', async () => {
    stubBrowser({ width: 800, height: 600 }, 'unavailable');

    await expect(compressImage(file('image/png'))).rejects.toThrow('CANVAS_UNAVAILABLE');
  });
});

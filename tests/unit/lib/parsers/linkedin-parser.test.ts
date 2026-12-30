import { describe, it, expect, vi } from 'vitest';
import { validateLinkedInPDF, validateLinkedInScreenshot, parseLinkedInPDF } from '@/lib/parsers/linkedin-parser';

// Mock the pdf.js legacy build for parseLinkedInPDF tests
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => {
  const mockGetTextContent = vi.fn().mockResolvedValue({
    items: [{ str: 'Hello' }, { str: 'World' }],
  });
  const mockGetPage = vi.fn().mockResolvedValue({ getTextContent: mockGetTextContent });
  return {
    version: '5.4.624',
    GlobalWorkerOptions: { workerSrc: '' },
    getDocument: vi.fn().mockReturnValue({
      destroy: vi.fn().mockResolvedValue(undefined),
      promise: Promise.resolve({ numPages: 2, getPage: mockGetPage }),
    }),
  };
});

const MB = 1024 * 1024;
const file = (name: string, type: string, size = 1024) => {
  const value = new File(['x'], name, { type });
  Object.defineProperty(value, 'size', { value: size });
  return value;
};

describe('Brand Boost file checks', () => {
  it.each([
    ['a PDF', file('cv.pdf', 'application/pdf'), true],
    ['a .PDF with a byte-stream type', file('CV.PDF', 'application/octet-stream'), true],
    ['exactly 5 MB', file('large.pdf', 'application/pdf', 5 * MB), true],
    [
      'a Word document',
      file('cv.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
      false,
    ],
    ['a file with neither extension nor type', file('cv', ''), false],
  ])('profile PDF: %s → %s', (_case, candidate, valid) => {
    expect(validateLinkedInPDF(candidate).valid).toBe(valid);
  });

  it('refuses a PDF over 5 MB and a screenshot over 4 MB (Vercel body limit) as too large, with no wording', () => {
    expect(validateLinkedInPDF(file('big.pdf', 'application/pdf', 5 * MB + 1))).toEqual({
      valid: false,
      reason: 'size',
    });
    expect(validateLinkedInScreenshot(file('shot.png', 'image/png', 4 * MB + 1))).toEqual({
      valid: false,
      reason: 'size',
    });
    expect(validateLinkedInScreenshot(file('shot.png', 'image/png', 4 * MB)).valid).toBe(true);
  });

  it.each(['image/jpeg', 'image/png', 'image/gif', 'image/webp'])('screenshot: takes %s', (type) => {
    expect(validateLinkedInScreenshot(file('shot', type)).valid).toBe(true);
  });

  it.each(['image/svg+xml', 'image/bmp', 'image/avif', 'application/pdf'])('screenshot: refuses %s', (type) => {
    expect(validateLinkedInScreenshot(file('shot.png', type))).toEqual({ valid: false, reason: 'type' });
  });
});

describe('parseLinkedInPDF', () => {
  it('should parse PDF and return text from all pages', async () => {
    const blob = new Blob(['fake pdf'], { type: 'application/pdf' });
    const file = new File([blob], 'profile.pdf', { type: 'application/pdf' });
    file.arrayBuffer = () => Promise.resolve(new ArrayBuffer(8));
    const result = await parseLinkedInPDF(file);
    expect(result).toBe('Hello World\n\nHello World');
  });

  it('should skip items without str property', async () => {
    const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const mockGetTextContent = vi.fn().mockResolvedValue({
      items: [{ str: 'Keep' }, { noStr: true }, { str: 'This' }],
    });
    const mockGetPage = vi.fn().mockResolvedValue({ getTextContent: mockGetTextContent });
    vi.mocked(pdfjsLib.getDocument).mockReturnValue({
      destroy: vi.fn().mockResolvedValue(undefined),
      promise: Promise.resolve({ numPages: 1, getPage: mockGetPage }),
    } as unknown as ReturnType<typeof pdfjsLib.getDocument>);

    const blob = new Blob(['fake'], { type: 'application/pdf' });
    const file = new File([blob], 'test.pdf', { type: 'application/pdf' });
    file.arrayBuffer = () => Promise.resolve(new ArrayBuffer(8));
    const result = await parseLinkedInPDF(file);
    expect(result).toBe('Keep  This');
  });

  it('should throw when running on server (no window)', async () => {
    const originalWindow = globalThis.window;
    // @ts-expect-error - simulating server environment
    delete globalThis.window;
    try {
      const pdf = file('profile.pdf', 'application/pdf');
      await expect(parseLinkedInPDF(pdf)).rejects.toThrow('PDF parsing only available in browser');
    } finally {
      globalThis.window = originalWindow;
    }
  });
});

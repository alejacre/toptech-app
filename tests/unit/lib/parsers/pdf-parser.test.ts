import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGetTextContent = vi.fn();
const mockGetViewport = vi.fn();
const mockRender = vi.fn();
const mockGetPage = vi.fn().mockResolvedValue({
  getTextContent: mockGetTextContent,
  getViewport: mockGetViewport,
  render: mockRender,
});
const mockNumPages = { value: 1 };

vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({
  version: '5.4.624',
  GlobalWorkerOptions: { workerSrc: '' },
  getDocument: vi.fn().mockImplementation(() => ({
    destroy: vi.fn().mockResolvedValue(undefined),
    promise: Promise.resolve({
      get numPages() {
        return mockNumPages.value;
      },
      getPage: mockGetPage,
    }),
  })),
}));

function createMockFile(name: string, size: number, type: string): File {
  const blob = new Blob(['x'.repeat(size)], { type });
  const file = new File([blob], name, { type });
  file.arrayBuffer = () => Promise.resolve(new ArrayBuffer(size));
  return file;
}

import { parseCV, validateCVFile, extractCVPageAsImage } from '@/lib/parsers/pdf-parser';
import { MIN_CV_TEXT_LENGTH } from '@/lib/resume/cv-text';

describe('pdf-parser', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockNumPages.value = 1;
  });

  describe('validateCVFile', () => {
    it('accepts valid PDF files', () => {
      const file = createMockFile('cv.pdf', 1024, 'application/pdf');
      expect(validateCVFile(file)).toEqual({ valid: true });
    });

    it('accepts valid DOCX files', () => {
      const file = createMockFile(
        'cv.docx',
        1024,
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      );
      expect(validateCVFile(file)).toEqual({ valid: true });
    });

    it('rejects unsupported file types', () => {
      const file = createMockFile('cv.txt', 1024, 'text/plain');
      expect(validateCVFile(file)).toEqual({ valid: false, error: 'cvFileType' });
    });

    it('rejects files over 5MB', () => {
      const file = createMockFile('cv.pdf', 6 * 1024 * 1024, 'application/pdf');
      expect(validateCVFile(file)).toEqual({ valid: false, error: 'cvFileTooLarge' });
    });

    it('accepts PDF by extension even with wrong mime type', () => {
      const file = createMockFile('cv.pdf', 1024, 'application/octet-stream');
      expect(validateCVFile(file)).toEqual({ valid: true });
    });

    it('accepts DOCX by extension even with wrong mime type', () => {
      const file = createMockFile('cv.docx', 1024, 'application/octet-stream');
      expect(validateCVFile(file)).toEqual({ valid: true });
    });
  });

  describe('parseCV', () => {
    it('throws for unsupported file format', async () => {
      const file = createMockFile('cv.txt', 100, 'text/plain');
      await expect(parseCV(file)).rejects.toThrow('UNSUPPORTED_FORMAT');
    });

    it('routes PDF files and extracts text', async () => {
      mockGetTextContent.mockResolvedValue({
        items: [
          { str: 'John Doe', transform: [1, 0, 0, 1, 50, 700], width: 80 },
          { str: 'Software Engineer', transform: [1, 0, 0, 1, 50, 680], width: 150 },
          {
            str: 'Experience section with lots of relevant text content',
            transform: [1, 0, 0, 1, 50, 650],
            width: 400,
          },
        ],
      });

      const file = createMockFile('cv.pdf', 1024, 'application/pdf');
      const result = await parseCV(file);
      expect(result).toContain('John Doe');
      expect(result).toContain('Software Engineer');
    });

    it('throws when PDF has no pages', async () => {
      mockNumPages.value = 0;
      const file = createMockFile('cv.pdf', 1024, 'application/pdf');
      await expect(parseCV(file)).rejects.toThrow('PDF_NO_PAGES');
    });

    it('throws when PDF has too many pages', async () => {
      mockNumPages.value = 51;
      const file = createMockFile('cv.pdf', 1024, 'application/pdf');
      await expect(parseCV(file)).rejects.toThrow('PDF_TOO_MANY_PAGES');
    });

    it('throws when no text can be extracted (scanned PDF)', async () => {
      mockGetTextContent.mockResolvedValue({ items: [] });
      const file = createMockFile('cv.pdf', 1024, 'application/pdf');
      await expect(parseCV(file)).rejects.toThrow('PDF_NO_TEXT');
    });

    it('refuses a PDF when one page cannot be read instead of returning the rest', async () => {
      mockNumPages.value = 2;
      mockGetTextContent
        .mockResolvedValueOnce({ items: [{ str: 'Page one text', transform: [1, 0, 0, 1, 50, 700], width: 80 }] })
        .mockRejectedValueOnce(new Error('Synthetic bad page'));
      const file = createMockFile('cv.pdf', 1024, 'application/pdf');

      await expect(parseCV(file)).rejects.toThrow('PDF_PAGE_UNREADABLE');
    });

    it('still reads as a scan when no page gives text, unreadable ones included', async () => {
      mockNumPages.value = 2;
      mockGetTextContent.mockResolvedValueOnce({ items: [] }).mockRejectedValueOnce(new Error('Synthetic bad page'));
      const file = createMockFile('cv.pdf', 1024, 'application/pdf');

      await expect(parseCV(file)).rejects.toThrow('PDF_NO_TEXT');
    });
  });

  describe('extractCVPageAsImage', () => {
    it('returns null for unsupported file types', async () => {
      const file = createMockFile('cv.txt', 1024, 'text/plain');
      const result = await extractCVPageAsImage(file);
      expect(result).toBeNull();
    });

    it('returns null when PDF has no pages', async () => {
      mockNumPages.value = 0;
      const file = createMockFile('cv.pdf', 1024, 'application/pdf');
      const result = await extractCVPageAsImage(file);
      expect(result).toBeNull();
    });

    it('caps canvas dimensions for oversized pages', async () => {
      const viewportCalls: number[] = [];
      mockGetViewport.mockImplementation(({ scale }: { scale: number }) => {
        viewportCalls.push(scale);
        if (viewportCalls.length === 1) {
          // First call: oversized viewport (simulating high-res scanned page)
          return { width: 6000, height: 8000 };
        }
        // Second call: after capping
        return { width: 3072, height: 4096 };
      });
      mockRender.mockReturnValue({ promise: Promise.resolve(), cancel: vi.fn() });

      const originalCreateElement = document.createElement.bind(document);
      vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
        if (tag === 'canvas') {
          const canvas = originalCreateElement('canvas');
          vi.spyOn(canvas, 'toDataURL').mockReturnValue('data:image/jpeg;base64,abc123');
          vi.spyOn(canvas, 'getContext').mockReturnValue({} as unknown as CanvasRenderingContext2D);
          return canvas;
        }
        return originalCreateElement(tag);
      });

      const file = createMockFile('cv.pdf', 1024, 'application/pdf');
      const result = await extractCVPageAsImage(file);

      expect(result).toEqual({
        base64: 'abc123',
        mediaType: 'image/jpeg',
        totalPages: 1,
      });

      // getViewport called twice: first to check dimensions, second with capped scale
      expect(mockGetViewport).toHaveBeenCalledTimes(2);
      expect(viewportCalls[0]).toBe(1.5);
      // Capped scale: 1.5 * min(4096/6000, 4096/8000) = 1.5 * 0.512 = 0.768
      expect(viewportCalls[1]).toBeCloseTo(1.5 * (4096 / 8000), 2);
    });

    it('succeeds without capping for normal-sized pages', async () => {
      mockGetViewport.mockImplementation(({ scale }: { scale: number }) => ({
        width: 612 * scale,
        height: 792 * scale,
      }));
      mockRender.mockReturnValue({ promise: Promise.resolve(), cancel: vi.fn() });

      const originalCreateElement = document.createElement.bind(document);
      vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
        if (tag === 'canvas') {
          const canvas = originalCreateElement('canvas');
          vi.spyOn(canvas, 'toDataURL').mockReturnValue('data:image/jpeg;base64,normalpage');
          vi.spyOn(canvas, 'getContext').mockReturnValue({} as unknown as CanvasRenderingContext2D);
          return canvas;
        }
        return originalCreateElement(tag);
      });

      const file = createMockFile('cv.pdf', 1024, 'application/pdf');
      const result = await extractCVPageAsImage(file);

      expect(result).toEqual({
        base64: 'normalpage',
        mediaType: 'image/jpeg',
        totalPages: 1,
      });
      // Only called once (no recalculation needed)
      expect(mockGetViewport).toHaveBeenCalledTimes(1);
    });

    it('falls back to lower scale on render failure', async () => {
      let renderCallCount = 0;
      mockGetViewport.mockImplementation(({ scale }: { scale: number }) => ({
        width: 612 * scale,
        height: 792 * scale,
      }));
      mockRender.mockImplementation(() => {
        renderCallCount++;
        if (renderCallCount <= 2) {
          return { promise: Promise.reject(new Error('render failed')), cancel: vi.fn() };
        }
        return { promise: Promise.resolve(), cancel: vi.fn() };
      });

      const originalCreateElement = document.createElement.bind(document);
      vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
        if (tag === 'canvas') {
          const canvas = originalCreateElement('canvas');
          vi.spyOn(canvas, 'toDataURL').mockReturnValue('data:image/jpeg;base64,fallback');
          vi.spyOn(canvas, 'getContext').mockReturnValue({} as unknown as CanvasRenderingContext2D);
          return canvas;
        }
        return originalCreateElement(tag);
      });

      const file = createMockFile('cv.pdf', 1024, 'application/pdf');
      const result = await extractCVPageAsImage(file);

      // First two scales fail, third (0.75) succeeds
      expect(result).toEqual({
        base64: 'fallback',
        mediaType: 'image/jpeg',
        totalPages: 1,
      });
      expect(renderCallCount).toBe(3);
    });

    it('returns null when all scales fail', async () => {
      mockGetViewport.mockReturnValue({ width: 800, height: 1100 });
      mockRender.mockImplementation(() => ({
        promise: Promise.reject(new Error('always fails')),
        cancel: vi.fn(),
      }));

      const originalCreateElement = document.createElement.bind(document);
      vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
        if (tag === 'canvas') {
          const canvas = originalCreateElement('canvas');
          vi.spyOn(canvas, 'getContext').mockReturnValue({} as unknown as CanvasRenderingContext2D);
          return canvas;
        }
        return originalCreateElement(tag);
      });

      const file = createMockFile('cv.pdf', 1024, 'application/pdf');
      const result = await extractCVPageAsImage(file);
      expect(result).toBeNull();
    });
  });

  describe('MIN_CV_TEXT_LENGTH', () => {
    it('is 100 characters', () => {
      expect(MIN_CV_TEXT_LENGTH).toBe(100);
    });
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseCV, extractCVPageAsImage } from '@/lib/parsers/pdf-parser';
import { parseLinkedInPDF } from '@/lib/parsers/linkedin-parser';

const mocks = vi.hoisted(() => ({
  destroy: vi.fn(),
  getDocument: vi.fn(),
  getPage: vi.fn(),
  getTextContent: vi.fn(),
  render: vi.fn(),
  convertToHtml: vi.fn(),
  html2canvas: vi.fn(),
}));
vi.mock('pdfjs-dist/legacy/build/pdf.mjs', () => ({
  version: 'test',
  GlobalWorkerOptions: {},
  getDocument: mocks.getDocument,
}));
vi.mock('mammoth', () => ({ convertToHtml: mocks.convertToHtml }));
vi.mock('html2canvas', () => ({ default: mocks.html2canvas }));

function file(name = 'synthetic.pdf') {
  const value = new File(['synthetic'], name);
  value.arrayBuffer = vi.fn().mockResolvedValue(new ArrayBuffer(8));
  return value;
}

describe('parser resource lifecycle', () => {
  let canvases: HTMLCanvasElement[];
  beforeEach(() => {
    vi.resetAllMocks();
    canvases = [];
    mocks.destroy.mockResolvedValue(undefined);
    mocks.getTextContent.mockResolvedValue({
      items: [{ str: 'Synthetic text', transform: [1, 0, 0, 1, 0, 100], width: 100 }],
    });
    mocks.render.mockImplementation(() => ({ promise: Promise.resolve(), cancel: vi.fn() }));
    mocks.getPage.mockResolvedValue({
      getTextContent: mocks.getTextContent,
      getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
      render: mocks.render,
    });
    mocks.getDocument.mockImplementation(() => ({
      promise: Promise.resolve({ numPages: 2, getPage: mocks.getPage }),
      destroy: mocks.destroy,
    }));
    const createElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
      const element = createElement(tag);
      if (element instanceof HTMLCanvasElement) {
        canvases.push(element);
        vi.spyOn(element, 'getContext').mockReturnValue({} as CanvasRenderingContext2D);
        vi.spyOn(element, 'toDataURL').mockReturnValue('data:image/jpeg;base64,c3ludGhldGlj');
      }
      return element;
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => vi.useRealTimers());

  it.each([parseCV, parseLinkedInPDF])('releases the worker after text extraction (%#)', async (parse) => {
    await expect(parse(file())).resolves.toContain('Synthetic text');
    expect(mocks.destroy).toHaveBeenCalledTimes(1);
  });

  it.each([parseCV, parseLinkedInPDF])('releases the loading task after invalid PDF rejection (%#)', async (parse) => {
    mocks.getDocument.mockReturnValue({
      promise: Promise.reject(new Error('invalid PDF')),
      destroy: mocks.destroy,
    });
    await expect(parse(file())).rejects.toThrow('invalid PDF');
    expect(mocks.destroy).toHaveBeenCalledTimes(1);
  });

  it.each([parseCV, parseLinkedInPDF])('releases the worker after page extraction fails (%#)', async (parse) => {
    mocks.getTextContent.mockRejectedValue(new Error('bad page'));
    await expect(parse(file())).rejects.toThrow();
    expect(mocks.destroy).toHaveBeenCalledTimes(1);
  });

  it.each([0, 51])('releases rejected %i-page CVs', async (numPages) => {
    mocks.getDocument.mockReturnValue({
      promise: Promise.resolve({ numPages }),
      destroy: mocks.destroy,
    });
    await expect(parseCV(file())).rejects.toThrow();
    expect(mocks.destroy).toHaveBeenCalledTimes(1);
  });

  it('loads the PDF and first page once across all scale retries and releases canvases', async () => {
    const value = file();
    mocks.render
      .mockImplementationOnce(() => ({ promise: Promise.reject(new Error('render')), cancel: vi.fn() }))
      .mockImplementationOnce(() => ({ promise: Promise.reject(new Error('render')), cancel: vi.fn() }));
    await expect(extractCVPageAsImage(value)).resolves.toEqual({
      base64: 'c3ludGhldGlj',
      mediaType: 'image/jpeg',
      totalPages: 2,
    });
    expect(value.arrayBuffer).toHaveBeenCalledTimes(1);
    expect(mocks.getDocument).toHaveBeenCalledTimes(1);
    expect(mocks.getPage).toHaveBeenCalledTimes(1);
    expect(mocks.render).toHaveBeenCalledTimes(3);
    expect(mocks.destroy).toHaveBeenCalledTimes(1);
    expect(canvases).toHaveLength(3);
    expect(canvases.every((canvas) => canvas.width === 0 && canvas.height === 0)).toBe(true);
  });

  it('clears the render timeout after success', async () => {
    vi.useFakeTimers();
    await extractCVPageAsImage(file());
    expect(vi.getTimerCount()).toBe(0);
    expect(mocks.destroy).toHaveBeenCalledTimes(1);
    expect(mocks.render.mock.results[0].value.cancel).not.toHaveBeenCalled();
  });

  it('releases an image loading task when the PDF cannot be opened', async () => {
    mocks.getDocument.mockReturnValue({
      promise: Promise.reject(new Error('invalid PDF')),
      destroy: mocks.destroy,
    });
    await expect(extractCVPageAsImage(file())).resolves.toBeNull();
    expect(mocks.destroy).toHaveBeenCalledTimes(1);
  });

  it('releases a PDF with no image pages', async () => {
    mocks.getDocument.mockReturnValue({ promise: Promise.resolve({ numPages: 0 }), destroy: mocks.destroy });
    await expect(extractCVPageAsImage(file())).resolves.toBeNull();
    expect(mocks.destroy).toHaveBeenCalledTimes(1);
  });

  it('releases the worker when the first image page is unavailable', async () => {
    mocks.getPage.mockRejectedValue(new Error('bad page'));
    await expect(extractCVPageAsImage(file())).resolves.toBeNull();
    expect(mocks.destroy).toHaveBeenCalledTimes(1);
  });

  it('clears the DOCX container and canvas when image encoding fails', async () => {
    mocks.convertToHtml.mockResolvedValue({ value: '<p>Synthetic resource marker</p>' });
    const canvas = document.createElement('canvas');
    vi.mocked(canvas.toDataURL).mockImplementation(() => {
      throw new Error('encoding');
    });
    mocks.html2canvas.mockResolvedValue(canvas);
    await expect(extractCVPageAsImage(file('synthetic.docx'))).resolves.toBeNull();
    expect(document.body.textContent).not.toContain('Synthetic resource marker');
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
  });

  it('cancels timed-out rendering before retrying at a lower scale', async () => {
    vi.useFakeTimers();
    let rejectRender!: (error: Error) => void;
    const cancel = vi.fn(() => rejectRender(new Error('cancelled')));
    mocks.render.mockImplementationOnce(() => ({
      promise: new Promise<void>((_, reject) => {
        rejectRender = reject;
      }),
      cancel,
    }));
    const pending = extractCVPageAsImage(file());
    await vi.advanceTimersByTimeAsync(15_000);
    await expect(pending).resolves.toMatchObject({ totalPages: 2 });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(mocks.render).toHaveBeenCalledTimes(2);
    expect(mocks.destroy).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('releases the worker and timers when every scale fails', async () => {
    vi.useFakeTimers();
    mocks.render.mockImplementation(() => ({ promise: Promise.reject(new Error('render')), cancel: vi.fn() }));
    await expect(extractCVPageAsImage(file())).resolves.toBeNull();
    expect(mocks.destroy).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('removes the hidden DOCX container when rendering fails', async () => {
    mocks.convertToHtml.mockResolvedValue({ value: '<p>Synthetic resource marker</p>' });
    mocks.html2canvas.mockRejectedValue(new Error('render failed'));
    await expect(extractCVPageAsImage(file('synthetic.docx'))).resolves.toBeNull();
    expect(document.body.textContent).not.toContain('Synthetic resource marker');
  });

  it('removes the DOCX container and clears its canvas after success', async () => {
    mocks.convertToHtml.mockResolvedValue({ value: '<p>Synthetic resource marker</p>' });
    const canvas = document.createElement('canvas');
    mocks.html2canvas.mockResolvedValue(canvas);
    await expect(extractCVPageAsImage(file('synthetic.docx'))).resolves.toMatchObject({ totalPages: 1 });
    expect(document.body.textContent).not.toContain('Synthetic resource marker');
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
  });

  // The DOCX is the user's markup and its container is attached to the live
  // document for html2canvas, so handlers, scripts and javascript: links must be
  // gone by then.
  it('sanitizes DOCX HTML before it enters the document', async () => {
    mocks.convertToHtml.mockResolvedValue({
      value:
        '<p>Synthetic resource marker</p><img src="x" onerror="window.__docxProbe=1">' +
        '<script>window.__docxProbe=1</script><a href="javascript:void(0)">Synthetic link</a>',
    });
    let rendered = '';
    mocks.html2canvas.mockImplementation(async (el: unknown) => {
      rendered = (el as HTMLElement).innerHTML;
      return document.createElement('canvas');
    });

    await expect(extractCVPageAsImage(file('synthetic.docx'))).resolves.toMatchObject({ totalPages: 1 });

    expect(rendered).toContain('Synthetic resource marker');
    expect(rendered).not.toMatch(/onerror/iu);
    expect(rendered).not.toMatch(/<script/iu);
    expect(rendered).not.toMatch(/javascript:/iu);
  });
});

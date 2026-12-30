import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { PDF_REQUESTS } from '../../../helpers/pdf-fixtures';
import { usePdfDownload } from '@/lib/pdf/use-pdf-download';
import { SAVE_BLOB_REVOKE_DELAY_MS } from '@/lib/utils/save-blob';

vi.mock('@react-pdf/renderer', () => {
  throw new Error('The client PDF hook must never load the local renderer');
});

const mockFetch = vi.fn<typeof fetch>();

function createPdfResponse(filename = 'server-safe.pdf'): Response {
  return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
}

describe('usePdfDownload', () => {
  const createObjectURL = vi.fn(() => 'blob:server-pdf');
  const revokeObjectURL = vi.fn();

  beforeEach(() => {
    mockFetch.mockReset();
    revokeObjectURL.mockClear();
    vi.stubGlobal('fetch', mockFetch);
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('trims a filename built from long fields to the length the server accepts', async () => {
    mockFetch.mockResolvedValue(createPdfResponse());
    const request = { ...PDF_REQUESTS.salary, filename: `salary-radar-${'r'.repeat(200)}` };
    const { result } = renderHook(() => usePdfDownload());

    await act(async () => {
      await result.current.downloadPdf(request);
    });

    const sent = JSON.parse(mockFetch.mock.calls[0][1]!.body as string) as { filename: string; payload: unknown };
    expect(sent.filename).toBe(request.filename.slice(0, 160));
    expect(sent.payload).toEqual(request.payload);
  });

  it('posts the descriptor, downloads the server PDF, and cleans up without a local renderer', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    mockFetch.mockResolvedValue(createPdfResponse('cover-letter-example.pdf'));
    const click = vi.fn();
    const originalCreateElement = document.createElement.bind(document);
    const created: HTMLAnchorElement[] = [];
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const element = originalCreateElement(tagName);
      if (tagName === 'a') {
        element.click = click;
        created.push(element as HTMLAnchorElement);
      }
      return element;
    });

    const { result } = renderHook(() => usePdfDownload());

    await act(async () => {
      await result.current.downloadPdf(PDF_REQUESTS.coverLetter);
    });

    expect(mockFetch).toHaveBeenCalledWith('/api/pdf', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(PDF_REQUESTS.coverLetter),
      cache: 'no-store',
      credentials: 'same-origin',
    });
    expect(click).toHaveBeenCalledOnce();
    expect(created[0].download).toBe('cover-letter-example.pdf');
    expect(created[0].isConnected).toBe(false);
    // The URL outlives the click so the browser can still read it.
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(SAVE_BLOB_REVOKE_DELAY_MS);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:server-pdf');
    expect(result.current.isGenerating).toBe(false);
    expect(result.current.errorCode).toBeNull();
  });

  it('surfaces a route error code and always resets loading state', async () => {
    mockFetch.mockResolvedValue(Response.json({ success: false, errorCode: 'blocked' }, { status: 403 }));
    const { result } = renderHook(() => usePdfDownload());

    await act(async () => {
      await result.current.downloadPdf(PDF_REQUESTS.cvRoast);
    });

    expect(result.current.errorCode).toBe('blocked');
    expect(result.current.isGenerating).toBe(false);
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('surfaces the stable per-user render limit code for localized UI copy', async () => {
    mockFetch.mockResolvedValue(Response.json({ success: false, errorCode: 'renderLimitReached' }, { status: 429 }));
    const { result } = renderHook(() => usePdfDownload());

    await act(async () => {
      await result.current.downloadPdf(PDF_REQUESTS.coverLetter);
    });

    expect(result.current.errorCode).toBe('renderLimitReached');
    expect(result.current.isGenerating).toBe(false);
  });

  it('maps middleware errors without an error code to localized client codes', async () => {
    mockFetch.mockResolvedValue(Response.json({ success: false, error: 'No autorizado' }, { status: 401 }));
    const { result } = renderHook(() => usePdfDownload());

    await act(async () => {
      await result.current.downloadPdf(PDF_REQUESTS.salary);
    });

    expect(result.current.errorCode).toBe('unauthorized');
    expect(result.current.isGenerating).toBe(false);
  });

  it('removes the link and revokes the object URL when the browser click fails', async () => {
    mockFetch.mockResolvedValue(createPdfResponse());
    const originalCreateElement = document.createElement.bind(document);
    let createdLink: HTMLAnchorElement | null = null;
    vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
      const element = originalCreateElement(tagName);
      if (tagName === 'a') {
        element.click = vi.fn(() => {
          throw new Error('download blocked');
        });
        createdLink = element as HTMLAnchorElement;
      }
      return element;
    });
    const { result } = renderHook(() => usePdfDownload());

    await act(async () => {
      await result.current.downloadPdf(PDF_REQUESTS.mockInterview);
    });

    expect(createdLink).not.toBeNull();
    expect((createdLink as HTMLAnchorElement | null)?.isConnected).toBe(false);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:server-pdf');
    expect(result.current.errorCode).toBe('downloadFailed');
    expect(result.current.isGenerating).toBe(false);
  });
});

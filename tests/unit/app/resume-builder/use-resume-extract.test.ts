import { act, renderHook, waitFor } from '@testing-library/react';
import { getFunctionName } from 'convex/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type FunctionRef = Parameters<typeof getFunctionName>[0];

const mocks = vi.hoisted(() => ({
  queries: {} as Record<string, unknown>,
  createFromExtraction: vi.fn(),
  push: vi.fn(),
  parseCV: vi.fn(),
  extractCVPageAsImage: vi.fn(),
  convex: { query: vi.fn() },
}));

// The real useAiJobLifecycle and useAiJob run on top of these, so the job only
// completes the way production sees it: through `aiJobs:getStatus`.
vi.mock('convex/react', () => ({
  useQuery: (ref: FunctionRef, args: unknown) => {
    const name = getFunctionName(ref);
    if (!(name in mocks.queries)) throw new Error(`Unexpected query ${name}`);
    return args === 'skip' ? undefined : mocks.queries[name];
  },
  useMutation: (ref: FunctionRef) => {
    const name = getFunctionName(ref);
    if (name !== 'resumeDocuments:createFromExtraction') throw new Error(`Unexpected mutation ${name}`);
    return mocks.createFromExtraction;
  },
  useConvex: () => mocks.convex,
}));
vi.mock('@/i18n/navigation', () => ({ useRouter: () => ({ push: mocks.push }) }));
vi.mock('@/lib/parsers/pdf-parser', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/parsers/pdf-parser')>()),
  parseCV: mocks.parseCV,
  extractCVPageAsImage: mocks.extractCVPageAsImage,
}));

import { useResumeExtract } from '@/app/[locale]/(app)/resume-builder/_hooks/use-resume-extract';
import { MIN_CV_TEXT_LENGTH } from '@/lib/resume/cv-text';

const fetchMock = vi.fn<typeof fetch>();
const COMPLETED = { status: 'completed', result: { sections: { summary: 'CV placeholder' } } };

function upload() {
  return {
    kind: 'file' as const,
    file: new File(['CV placeholder'], 'cv-placeholder.pdf', { type: 'application/pdf' }),
  };
}

/** `/api/resume/extract` answers with `json`; error reports are accepted. */
function serveExtract(json: unknown) {
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url === '/api/error-log' || url === '/api/resume/extract') {
      return { ok: true, status: 200, json: async () => (url === '/api/error-log' ? {} : json) } as Response;
    }
    throw new Error(`Unexpected fetch ${url}`);
  });
}

function fetchedUrls() {
  return fetchMock.mock.calls.map(([url]) => String(url));
}

function reportedPhases() {
  return fetchMock.mock.calls
    .filter(([url]) => url === '/api/error-log')
    .map(([, init]) => (JSON.parse(String(init?.body)) as { phase: string }).phase);
}

describe('useResumeExtract', () => {
  beforeEach(() => {
    sessionStorage.clear();
    mocks.queries = { 'aiJobs:getLatestActive': null, 'aiJobs:getStatus': null };
    mocks.createFromExtraction.mockReset();
    mocks.push.mockReset();
    mocks.parseCV.mockReset();
    mocks.extractCVPageAsImage.mockReset();
    fetchMock.mockReset();
    serveExtract({ success: true, jobId: 'job_1' });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    sessionStorage.clear();
  });

  it('turns a job that completed across a reload into a document with the remembered title, roast and target', async () => {
    sessionStorage.setItem(
      'resumeExtract.meta',
      JSON.stringify({
        title: 'CV placeholder',
        roastId: 'roast_1',
        targetRole: 'Data analyst',
        careerLevel: 'student',
      }),
    );
    sessionStorage.setItem('resumeExtract.jobId', 'job_1');
    mocks.queries['aiJobs:getStatus'] = COMPLETED;
    mocks.createFromExtraction.mockResolvedValue('doc_1');

    renderHook(() => useResumeExtract());

    // The new document opens on the review, to check what was read before improving it.
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/resume-builder/doc_1?imported=1'));
    expect(mocks.createFromExtraction).toHaveBeenCalledWith({
      aiJobId: 'job_1',
      title: 'CV placeholder',
      locale: 'es',
      sourceRoastId: 'roast_1',
      targetRole: 'Data analyst',
      careerLevel: 'student',
    });
    expect(sessionStorage.getItem('resumeExtract.meta')).toBeNull();
  });

  it('says a page could not be read, and sends nothing, when the parser refuses a partial CV', async () => {
    mocks.parseCV.mockRejectedValue(new Error('PDF_PAGE_UNREADABLE'));
    mocks.extractCVPageAsImage.mockResolvedValue({ base64: 'c3ludGhldGlj', mediaType: 'image/jpeg' });
    const { result } = renderHook(() => useResumeExtract());

    await act(() => result.current.start(upload(), 'CV placeholder'));

    expect(result.current.error).toBe('validation.cvPageUnreadable');
    expect(result.current.isLoading).toBe(false);
    expect(fetchedUrls()).not.toContain('/api/resume/extract');
    expect(reportedPhases()).toEqual(['pdf_parse']);
  });

  it('stops loading and reports it when the finished extraction cannot become a document', async () => {
    mocks.parseCV.mockResolvedValue('x'.repeat(MIN_CV_TEXT_LENGTH));
    mocks.queries['aiJobs:getStatus'] = { status: 'processing' };
    mocks.createFromExtraction.mockRejectedValue(new Error('Synthetic create failure'));
    const { result, rerender } = renderHook(() => useResumeExtract());

    await act(() => result.current.start(upload(), 'CV placeholder'));
    expect(result.current.isLoading).toBe(true);

    mocks.queries['aiJobs:getStatus'] = COMPLETED;
    rerender();

    await waitFor(() => expect(result.current.error).toBe('createFailed'));
    expect(mocks.createFromExtraction).toHaveBeenCalledWith({
      aiJobId: 'job_1',
      title: 'CV placeholder',
      locale: 'es',
      sourceRoastId: undefined,
    });
    expect(result.current.isLoading).toBe(false);
    expect(reportedPhases()).toEqual(['resume_document_create']);
    expect(mocks.push).not.toHaveBeenCalled();
  });

  // An unreadable scan is the user's file, not a bug: only real parser failures
  // reach the error log, and neither one calls the extract API.
  it.each([
    { source: 'an unreadable scan', parse: () => Promise.resolve('CV placeholder'), error: 'tooShort', logged: [] },
    {
      source: 'a parser failure',
      parse: () => Promise.reject(new Error('Synthetic parse failure')),
      error: 'parseFailed',
      logged: ['pdf_parse'],
    },
  ])('shows $error for $source and logs $logged', async ({ parse, error, logged }) => {
    mocks.parseCV.mockImplementation(parse);
    mocks.extractCVPageAsImage.mockResolvedValue(null);
    const { result } = renderHook(() => useResumeExtract());

    await act(() => result.current.start(upload(), 'CV placeholder'));

    expect(result.current.error).toBe(error);
    expect(result.current.isLoading).toBe(false);
    expect(reportedPhases()).toEqual(logged);
    expect(fetchedUrls()).toEqual(logged.map(() => '/api/error-log'));
  });

  it('shows extractFailed when the extract API refuses the CV', async () => {
    const cvText = 'x'.repeat(MIN_CV_TEXT_LENGTH);
    mocks.parseCV.mockResolvedValue(cvText);
    serveExtract({ success: false, error: 'Synthetic refusal' });
    const { result } = renderHook(() => useResumeExtract());

    await act(() => result.current.start(upload(), 'CV placeholder'));

    expect(result.current.error).toBe('extractFailed');
    expect(result.current.isLoading).toBe(false);
    const extractCall = fetchMock.mock.calls.find(([url]) => url === '/api/resume/extract');
    expect(JSON.parse(String(extractCall?.[1]?.body))).toEqual({ locale: 'es', title: 'CV placeholder', cvText });
    expect(reportedPhases()).toEqual(['resume_extract']);
  });
});

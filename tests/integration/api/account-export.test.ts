// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';
import JSZip from 'jszip';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyFn = (...args: any[]) => any;

const { mockUserBudget } = vi.hoisted(() => ({ mockUserBudget: vi.fn() }));

vi.mock('@/lib/api/with-rate-limit', () => ({
  withRateLimit: (handler: AnyFn) => handler,
  // The per-user bucket the export_my_data MCP tool shares: a spent one stops the route.
  withUserRateLimit: (handler: AnyFn) => async (req: NextRequest, auth: { userId: string }) =>
    (await mockUserBudget(auth.userId, req.nextUrl.pathname)) ?? handler(req, auth),
}));

const mockConvex = { query: vi.fn() };
const signedIn = () => ({ email: 'ana@example.com', userId: 'user_ana', convex: mockConvex });
let authOverride: object | null = signedIn();

vi.mock('@/lib/api/with-auth', () => ({
  withAuth: (handler: AnyFn) => (req: Request) => {
    if (!authOverride) return new Response(JSON.stringify({ success: false }), { status: 401 });
    return handler(req, authOverride);
  },
}));

import { POST } from '@/app/api/account/export/route';
import { silenceConsoleError } from './helpers';

const second = { tableIndex: 5, sourceIndex: 0, keyIndex: 0, cursor: null };

function makeReq(): NextRequest {
  return new NextRequest('http://localhost:3000/api/account/export', { method: 'POST' });
}

describe('POST /api/account/export', () => {
  let restore: () => void;
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    restore = silenceConsoleError();
    authOverride = signedIn();
    mockUserBudget.mockResolvedValue(null);
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    restore();
    vi.unstubAllGlobals();
  });

  it('returns 401 when not signed in', async () => {
    authOverride = null;
    expect((await POST(makeReq())).status).toBe(401);
  });

  it('counts the export in the user bucket for its route', async () => {
    mockConvex.query.mockResolvedValueOnce({ table: 'users', rows: [], files: [], next: null });
    expect((await POST(makeReq())).status).toBe(200);
    expect(mockUserBudget).toHaveBeenCalledWith('user_ana', '/api/account/export');
  });

  it('stops before reading any data when the user bucket is spent', async () => {
    mockUserBudget.mockResolvedValue(new Response(null, { status: 429 }));
    expect((await POST(makeReq())).status).toBe(429);
    expect(mockConvex.query).not.toHaveBeenCalled();
  });

  it('zips every exported page and the stored files', async () => {
    mockConvex.query
      .mockResolvedValueOnce({
        table: 'cvRoasts',
        rows: [{ _id: 'r1', cvContent: 'CV de Ana' }],
        files: [{ table: 'cvRoasts', storageId: 'kg1', contentType: 'application/pdf', url: 'https://files/kg1' }],
        next: second,
      })
      .mockResolvedValueOnce({ table: 'users', rows: [{ email: 'ana@example.com' }], files: [], next: null });
    fetchMock.mockResolvedValue(new Response(new Uint8Array([37, 80, 68, 70])));

    const res = await POST(makeReq());

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/zip');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(mockConvex.query).toHaveBeenNthCalledWith(2, expect.anything(), { position: second });
    const zip = await JSZip.loadAsync(await res.arrayBuffer());
    const data = JSON.parse(await zip.file('data.json')!.async('string'));
    expect(data.tables).toEqual({
      cvRoasts: [{ _id: 'r1', cvContent: 'CV de Ana' }],
      users: [{ email: 'ana@example.com' }],
    });
    expect(Object.keys(zip.files)).toContain('files/cvRoasts/kg1.pdf');
    expect(fetchMock).toHaveBeenCalledWith('https://files/kg1', expect.anything());
  });

  it('lists a file it could not download instead of failing the export', async () => {
    mockConvex.query.mockResolvedValueOnce({
      table: 'cvRoasts',
      rows: [],
      files: [{ table: 'cvRoasts', storageId: 'kg2', url: 'https://files/kg2' }],
      next: null,
    });
    fetchMock.mockResolvedValue(new Response('gone', { status: 404 }));

    const res = await POST(makeReq());
    const zip = await JSZip.loadAsync(await res.arrayBuffer());
    const data = JSON.parse(await zip.file('data.json')!.async('string'));

    expect(res.status).toBe(200);
    expect(data.missingFiles).toEqual([{ table: 'cvRoasts', storageId: 'kg2' }]);
  });

  it('downloads files a few at a time and streams a ZIP that keeps every file', async () => {
    const files = Array.from({ length: 10 }, (_, i) => ({
      table: 'mockInterviews',
      storageId: `kg${i}`,
      contentType: 'audio/webm',
      url: `https://files/kg${i}`,
    }));
    mockConvex.query.mockResolvedValueOnce({ table: 'mockInterviews', rows: [], files, next: null });
    let inFlight = 0;
    let peak = 0;
    fetchMock.mockImplementation(async (url: string) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight -= 1;
      return url.endsWith('kg3') ? new Response('gone', { status: 404 }) : new Response(new Uint8Array(64 * 1024));
    });

    const res = await POST(makeReq());

    expect(res.status).toBe(200);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(6);
    const zip = await JSZip.loadAsync(await res.arrayBuffer());
    const data = JSON.parse(await zip.file('data.json')!.async('string'));
    expect(data.missingFiles).toEqual([{ table: 'mockInterviews', storageId: 'kg3' }]);
    const stored = Object.values(zip.files).filter((f) => !f.dir && f.name.startsWith('files/mockInterviews/'));
    expect(stored).toHaveLength(9);
    expect((await zip.file('files/mockInterviews/kg0.webm')!.async('uint8array')).byteLength).toBe(64 * 1024);
  });
});

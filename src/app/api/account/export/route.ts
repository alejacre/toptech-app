import { NextRequest, NextResponse } from 'next/server';
import JSZip from 'jszip';
import { api } from '../../../../../convex/_generated/api';
import { withAuth, type AuthContext } from '@/lib/api/with-auth';
import { withRateLimit, withUserRateLimit } from '@/lib/api/with-rate-limit';
import { bareMimeType, DOCX_MIME, PDF_MIME } from '@/lib/utils/upload-rules';

export const maxDuration = 60;

/** Upper bounds so one export cannot pin the function: pages and stored bytes. */
const MAX_PAGES = 2000;
const MAX_FILE_BYTES = 50 * 1024 * 1024;
/** Stored files downloaded at once: enough to overlap slow fetches within maxDuration. */
const FILE_FETCH_CONCURRENCY = 6;

type ExportPage = typeof api.accountData.exportPage._returnType;
type ExportFile = ExportPage['files'][number];

const EXTENSIONS: Record<string, string> = {
  [PDF_MIME]: 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  [DOCX_MIME]: 'docx',
};

function extensionOf(contentType: string | undefined): string {
  return EXTENSIONS[bareMimeType(contentType)] ?? 'bin';
}

async function download(url: string): Promise<ArrayBuffer | null> {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
  return response?.ok ? await response.arrayBuffer().catch(() => null) : null;
}

/**
 * Adds the files to the ZIP, FILE_FETCH_CONCURRENCY downloads at a time, and
 * returns the ones it could not include (failed download or over the byte cap),
 * in export order.
 */
async function addFiles(zip: JSZip, files: ExportFile[]): Promise<{ table: string; storageId: string }[]> {
  const missing = new Set<number>();
  let bytes = 0;
  let next = 0;
  async function worker(): Promise<void> {
    while (next < files.length) {
      const index = next++;
      const file = files[index];
      const body = await download(file.url);
      if (!body || bytes + body.byteLength > MAX_FILE_BYTES) {
        missing.add(index);
        continue;
      }
      bytes += body.byteLength;
      zip.file(`files/${file.table}/${file.storageId}.${extensionOf(file.contentType)}`, body);
    }
  }
  await Promise.all(Array.from({ length: Math.min(FILE_FETCH_CONCURRENCY, files.length) }, worker));
  return files
    .filter((_, index) => missing.has(index))
    .map((file) => ({ table: file.table, storageId: file.storageId }));
}

/**
 * Streams the ZIP as it is compressed, so the response is never buffered whole
 * (Vercel rejects buffered function responses above 4.5 MB).
 */
function zipStream(zip: JSZip): ReadableStream<Uint8Array> {
  const helper = zip.generateInternalStream({ type: 'uint8array', compression: 'DEFLATE', streamFiles: true });
  return new ReadableStream<Uint8Array>({
    start(controller) {
      helper
        .on('data', (chunk) => {
          controller.enqueue(chunk);
          if ((controller.desiredSize ?? 1) <= 0) helper.pause();
        })
        .on('error', (error) => controller.error(error))
        .on('end', () => controller.close());
    },
    pull() {
      helper.resume();
    },
    cancel() {
      helper.pause();
    },
  });
}

/**
 * Self-service data export (GDPR art. 15 and 20): every row tied to the account
 * as JSON plus the stored files (CVs, screenshots, recorded answers) in a ZIP.
 * The subject is the signed-in account; Convex derives it from the identity.
 * Counted per IP and in the per-user bucket the export_my_data MCP tool shares.
 */
async function handler(_request: NextRequest, auth: AuthContext): Promise<Response> {
  const tables: Record<string, unknown[]> = {};
  const files: ExportFile[] = [];
  let position: ExportPage['next'] = null;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result: ExportPage = await auth.convex.query(api.accountData.exportPage, position ? { position } : {});
    if (result.table) (tables[result.table] ??= []).push(...result.rows);
    files.push(...result.files);
    position = result.next;
    if (!position) break;
  }
  if (position) {
    console.error('Account export exceeded the page bound');
    return NextResponse.json({ success: false, code: 'ACCOUNT_EXPORT_TOO_LARGE' }, { status: 500 });
  }

  const zip = new JSZip();
  const missingFiles = await addFiles(zip, files);

  zip.file(
    'data.json',
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        account: auth.email,
        format:
          'tables: rows tied to your account, by table. files/: the documents you uploaded or recorded, named by table and file id.',
        tables,
        missingFiles,
      },
      null,
      2,
    ),
  );

  const date = new Date().toISOString().slice(0, 10);
  return new Response(zipStream(zip), {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="toptech-data-${date}.zip"`,
      'Cache-Control': 'no-store',
    },
  });
}

export const POST = withRateLimit(withAuth(withUserRateLimit(handler)));

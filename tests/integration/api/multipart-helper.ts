/**
 * Manual multipart/form-data request builder for jsdom tests.
 *
 * ## Why this exists
 *
 * jsdom's Request + FormData integration doesn't produce a real multipart
 * stream — it stringifies FormData bodies to "text/plain" — so passing
 * `new Request('...', { body: formData })` to a route that calls
 * `request.formData()` silently misparses.
 *
 * The cleanest long-term fix is to run these tests against a real Next.js
 * server (e.g. via `next-test-api-route-handler` or a supertest-style
 * harness). Until we invest in that, this builder produces RFC-7578
 * compliant bodies that Next.js's native `formData()` correctly parses.
 *
 * ## Why not just use Node 20+'s native undici FormData?
 *
 * Same reason: the test runs under jsdom's Request shim, not Node's native
 * one. The issue is in how the Request body is *serialized*, not in FormData
 * itself.
 *
 * ## Usage
 *
 * ```ts
 * const req = await buildMultipartRequest('http://localhost/api/x', {
 *   uploadMode: 'pdf',
 *   privacyConsent: 'true',
 *   file: { content: pdfBytes, filename: 'cv.pdf', contentType: 'application/pdf' },
 * });
 * const res = await POST(req);
 * ```
 *
 * Remove this helper and the surrounding tests can be rewritten to use
 * supertest once we stand up a test server.
 */
import { NextRequest } from 'next/server';

const CRLF = '\r\n';

export type MultipartField = string | File | { content: string | Uint8Array; filename: string; contentType: string };

export async function buildMultipartRequest(url: string, fields: Record<string, MultipartField>): Promise<NextRequest> {
  const boundary = '----TestBoundary' + Math.random().toString(36).slice(2);
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];

  for (const [key, value] of Object.entries(fields)) {
    chunks.push(encoder.encode(`--${boundary}${CRLF}`));

    if (typeof value === 'string') {
      chunks.push(encoder.encode(`Content-Disposition: form-data; name="${key}"${CRLF}${CRLF}${value}${CRLF}`));
    } else if (value instanceof File) {
      const filename = value.name || 'blob';
      const contentType = value.type || 'application/octet-stream';
      chunks.push(
        encoder.encode(
          `Content-Disposition: form-data; name="${key}"; filename="${filename}"${CRLF}` +
            `Content-Type: ${contentType}${CRLF}${CRLF}`,
        ),
      );
      // jsdom's File.arrayBuffer() is unreliable, so we use .text() + encode.
      const text = await value.text();
      chunks.push(encoder.encode(text));
      chunks.push(encoder.encode(CRLF));
    } else {
      // plain-object file shape: { content, filename, contentType }
      const header =
        `Content-Disposition: form-data; name="${key}"; filename="${value.filename}"${CRLF}` +
        `Content-Type: ${value.contentType}${CRLF}${CRLF}`;
      chunks.push(encoder.encode(header));
      if (typeof value.content === 'string') {
        chunks.push(encoder.encode(value.content));
      } else {
        chunks.push(value.content);
      }
      chunks.push(encoder.encode(CRLF));
    }
  }

  chunks.push(encoder.encode(`--${boundary}--${CRLF}`));

  let total = 0;
  for (const c of chunks) total += c.length;
  const body = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    body.set(c, offset);
    offset += c.length;
  }

  return new NextRequest(url, {
    method: 'POST',
    body,
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}` },
  });
}

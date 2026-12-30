export type BoundedRead = { ok: true; bytes: Uint8Array } | { ok: false; reason: 'tooLarge' | 'invalid' };

/**
 * The body of a request or response, refused as soon as it passes `maxBytes`
 * (declared `Content-Length` first, then the bytes actually streamed), so an
 * oversized or endless body never fills memory. `invalid`: a malformed
 * `Content-Length`, no body, or a stream that failed mid-read.
 */
export async function readBounded(message: Request | Response, maxBytes: number): Promise<BoundedRead> {
  const contentLength = message.headers.get('content-length');
  if (contentLength !== null) {
    const declared = Number(contentLength);
    if (!Number.isSafeInteger(declared) || declared < 0) return { ok: false, reason: 'invalid' };
    if (declared > maxBytes) return { ok: false, reason: 'tooLarge' };
  }
  if (!message.body) return { ok: false, reason: 'invalid' };

  const reader = message.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        // The size violation stands even if cancelling the stream fails.
        await reader.cancel().catch(() => {});
        return { ok: false, reason: 'tooLarge' };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, reason: 'invalid' };
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes };
}

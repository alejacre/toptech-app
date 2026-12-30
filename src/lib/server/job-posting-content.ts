import { z } from 'zod';
import { stripHtml } from '@/lib/utils/extract-job';
import { assertResolvesToPublicAddress, isSafeUrl } from '@/lib/server/public-address';
import { readBounded } from '@/lib/server/read-bounded';

/**
 * The text of a job posting, from its URL or pasted text, for the extractJob
 * AI job. Shared by /api/extract-job and the user MCP's extract_job_posting,
 * so both apply the same SSRF guard, size caps and input rules.
 */

const MAX_REDIRECTS = 5;
const MAX_TEXT_LENGTH = 12_000;
/** Bytes read from a fetched page before giving up. */
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const TEXT_CONTENT_TYPES = ['text/html', 'application/xhtml+xml', 'text/plain'];

/**
 * Reads at most MAX_RESPONSE_BYTES of a text response; anything else (PDFs,
 * images, downloads, endless streams) is refused before it fills memory.
 */
async function readTextBody(response: Response): Promise<string> {
  const contentType = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!TEXT_CONTENT_TYPES.includes(contentType)) throw new Error('unsupported_content_type');
  const read = await readBounded(response, MAX_RESPONSE_BYTES);
  if (!read.ok) throw new Error(read.reason === 'tooLarge' ? 'response_too_large' : 'unreadable_body');
  return new TextDecoder().decode(read.bytes);
}

export const extractJobInputSchema = z
  .object({
    url: z.string().trim().url().max(2000).optional(),
    text: z
      .string()
      .max(MAX_TEXT_LENGTH * 4)
      .optional(),
  })
  .refine((body) => Boolean(body.url || body.text?.trim()), { message: 'Provide url or text' });

/**
 * Fetch a URL's text, following redirects MANUALLY so every hop is
 * re-validated through isSafeUrl. With the default redirect:'follow', an
 * attacker-controlled public URL could 302 to a private/metadata address
 * (169.254.169.254, 10.x, etc.) after the initial allowlist check — classic
 * SSRF. We reject any redirect target that fails isSafeUrl and cap hop count.
 * Each hop is also resolved through DNS right before the request so a public
 * hostname pointing at a private address (rebinding, nip.io-style names) is
 * refused too (see lib/server/public-address.ts).
 */
async function fetchUrlContent(initialUrl: string): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);

  try {
    let url = initialUrl;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      await assertResolvesToPublicAddress(new URL(url).hostname);
      const response = await fetch(url, {
        signal: controller.signal,
        redirect: 'manual',
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; JobInfoBot/1.0)',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
      });

      // Manual redirect: validate the next hop before following it.
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) throw new Error(`HTTP ${response.status} without location`);
        const next = new URL(location, url).toString();
        if (!isSafeUrl(next)) throw new Error('unsafe_redirect');
        url = next;
        continue;
      }

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }

      const html = await readTextBody(response);
      const text = stripHtml(html);
      return text.slice(0, MAX_TEXT_LENGTH);
    }

    throw new Error('too_many_redirects');
  } finally {
    clearTimeout(timeout);
  }
}

export type JobPostingContent = { content: string } | { error: 'unsafe_url' | 'fetch_failed' };

/** The posting text to extract from: the fetched URL, or the pasted text, capped. */
export async function loadJobPostingContent(input: z.infer<typeof extractJobInputSchema>): Promise<JobPostingContent> {
  if (input.url) {
    if (!isSafeUrl(input.url)) return { error: 'unsafe_url' };
    try {
      return { content: await fetchUrlContent(input.url) };
    } catch {
      return { error: 'fetch_failed' };
    }
  }
  return { content: (input.text as string).slice(0, MAX_TEXT_LENGTH) };
}

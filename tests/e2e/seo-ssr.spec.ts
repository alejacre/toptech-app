import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';

/**
 * What a crawler gets before any JavaScript runs: the raw server HTML of the
 * public landing and tool pages. Fetched with `request`, so nothing hydrates.
 */

const LOCALE_PREFIXES = ['', '/en', '/fr', '/it'] as const;
/** Each tool page and the menu entry (`nav.links`) that names it: the heading is that same name. */
const TOOL_PAGES = {
  '/cv-roast': 'cvRoast',
  '/salary': 'salary',
  '/brand-boost': 'brandBoost',
  '/mock-interview': 'mockInterview',
  '/cover-letter': 'coverLetter',
  '/resume-builder': 'resumeBuilder',
} as const;

function toolName(prefix: string, key: string): string {
  const file = path.join(__dirname, `../../messages/${prefix.slice(1) || 'es'}.json`);
  const messages = JSON.parse(readFileSync(file, 'utf8')) as { nav: { links: Record<string, string> } };
  return messages.nav.links[key];
}

/** Visible body text: tags, scripts, styles and templates removed. */
function bodyText(html: string): string {
  const body = html.match(/<body[\s\S]*<\/body>/)?.[0] ?? '';
  return body
    .replace(/<(script|style|template)\b[\s\S]*?<\/\1>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function headingsLevel1(html: string): string[] {
  return [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').trim());
}

test.describe('server-rendered structured data', () => {
  for (const prefix of LOCALE_PREFIXES) {
    test(`${prefix || '/'} VideoObject points at real YouTube URLs`, async ({ request }) => {
      const html = await (await request.get(prefix || '/')).text();
      const video = [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)]
        .map((m) => JSON.parse(m[1]) as Record<string, unknown>)
        .find((schema) => schema['@type'] === 'VideoObject');

      expect(video).toBeDefined();
      const [thumbnail] = video!.thumbnailUrl as string[];
      expect(thumbnail).toMatch(/^https:\/\/i\.ytimg\.com\/vi\/[\w-]{11}\/hqdefault\.jpg$/);
      expect(video!.contentUrl).toMatch(/^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{11}$/);
      expect(video!.embedUrl).toMatch(/^https:\/\/www\.youtube-nocookie\.com\/embed\/[\w-]{11}$/);
    });
  }
});

test.describe('tool landing pages render for crawlers without JavaScript', () => {
  for (const prefix of LOCALE_PREFIXES) {
    for (const [tool, nameKey] of Object.entries(TOOL_PAGES)) {
      const url = `${prefix}${tool}`;

      test(`${url} ships its heading, copy and signup CTA in the server HTML`, async ({ request }) => {
        const response = await request.get(url);
        expect(response.status()).toBe(200);
        const html = await response.text();

        expect(headingsLevel1(html)).toEqual([toolName(prefix, nameKey)]);
        expect(bodyText(html).length).toBeGreaterThan(200);
        expect(html).toMatch(/href="[^"]*\/auth\/signup\?redirect=[^"]*"/);
      });
    }

    test(`${prefix}/resources ships its heading and copy in the server HTML`, async ({ request }) => {
      const html = await (await request.get(`${prefix}/resources`)).text();
      expect(headingsLevel1(html)).toHaveLength(1);
      expect(bodyText(html).length).toBeGreaterThan(200);
    });
  }
});

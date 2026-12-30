/**
 * After `next build` (webpack or Turbopack, which Vercel uses): the public marketing
 * pages are prerendered for every locale, their HTML and RSC payloads (the page's and
 * its per-segment ones) carry no session (no token, no Convex Auth server state), and
 * the browser bundle registers Convex Auth's React context under one module id, the one
 * both its exported hooks and BrowserSessionAuthProvider (an alias import) use.
 *
 * Run: `bun run check:static-pages` (part of `bun run check`; exit code 1 lists every failure).
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { LOCALES } from '../src/i18n/locales';
import { AUTH_CONTEXT_MARKER, authContextModuleIds, sessionLeaks } from './static-pages-check';

const BUILD = path.resolve(__dirname, '../.next');

/** Every page of src/app/[locale]/(public), by URL path without the locale. */
const STATIC_PAGES = [
  '',
  '/contact',
  '/cookies',
  '/diagnostico',
  '/diagnostico/completo',
  '/enterprise',
  '/newsletter/confirm',
  '/pricing',
  '/privacy',
  '/terms',
  '/unsubscribe',
];

function filesUnder(directory: string, extension: string): string[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith(extension))
    .map((file) => path.join(directory, file));
}

function checkPages(failures: string[]): number {
  let checked = 0;
  for (const locale of LOCALES) {
    for (const page of STATIC_PAGES) {
      const base = path.join(BUILD, 'server/app', `${locale}${page}`);
      const html = `${base}.html`;
      if (!existsSync(html)) {
        failures.push(`/${locale}${page} is not prerendered (no ${path.relative(BUILD, html)})`);
        continue;
      }
      const payloads = [html, `${base}.rsc`].filter(existsSync).concat(filesUnder(`${base}.segments`, '.rsc'));
      for (const file of payloads) {
        for (const what of sessionLeaks(readFileSync(file, 'utf8'))) {
          failures.push(`${path.relative(BUILD, file)} contains ${what}`);
        }
      }
      checked += 1;
    }
  }
  return checked;
}

function authContextModules(): Set<string> {
  const ids = new Set<string>();
  for (const file of filesUnder(path.join(BUILD, 'static/chunks'), '.js')) {
    const source = readFileSync(file, 'utf8');
    if (!source.includes(AUTH_CONTEXT_MARKER)) continue;
    for (const id of authContextModuleIds(source)) ids.add(id === 'unknown' ? `unknown module in ${file}` : id);
  }
  return ids;
}

function main(): void {
  if (!existsSync(BUILD)) {
    console.error('No .next build: run `next build` first.');
    process.exit(1);
  }
  const failures: string[] = [];
  const checked = checkPages(failures);
  const modules = authContextModules();
  if (modules.size !== 1) {
    failures.push(
      `Convex Auth's React context is in ${modules.size} browser modules (${[...modules].join(', ')}), not 1`,
    );
  }
  if (failures.length > 0) {
    console.error(failures.map((failure) => `✗ ${failure}`).join('\n'));
    process.exit(1);
  }
  console.log(`✓ ${checked} static pages, no session in their HTML or RSC; one Convex Auth context module.`);
}

main();

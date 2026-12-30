// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Small source rules that used to live only as sentences in the docs. */

const ROOT = resolve(__dirname, '../../..');

function sources(dir: string): string[] {
  return readdirSync(dir)
    .filter((entry) => entry !== 'node_modules' && entry !== '_generated')
    .flatMap((entry) => {
      const path = join(dir, entry);
      return statSync(path).isDirectory() ? sources(path) : [path];
    })
    .filter((path) => /\.(ts|tsx)$/.test(path) && !/\.(test|spec)\./.test(path));
}

const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const read = (path: string) => ({ rel: relative(ROOT, path), code: stripComments(readFileSync(path, 'utf8')) });

describe('source invariants', () => {
  it('every <html> root carries fontVariables (the macron fallback font)', () => {
    const roots = sources(join(ROOT, 'src/app'))
      .map(read)
      .filter((f) => /<html[\s>]/.test(f.code));
    expect(roots.length).toBeGreaterThan(0);
    const missing = roots.filter((f) => !/<html[^>]*className=\{[^}]*fontVariables/.test(f.code)).map((f) => f.rel);
    expect(missing).toEqual([]);
  });

  it('every shell renders SkipToContent and the main-content landmark', () => {
    const shells = [
      'src/components/shell/authenticated-shell.tsx',
      'src/components/general/page-layout.tsx',
      'src/components/b2b/b2b-shell.tsx',
      'src/components/admin/admin-layout.tsx',
    ].map((rel) => read(join(ROOT, rel)));
    const missing = shells
      .filter((f) => !/<SkipToContent\b/.test(f.code) || !/<main\b[^>]*id=\{MAIN_CONTENT_ID\}/.test(f.code))
      .map((f) => f.rel);
    expect(missing).toEqual([]);
  });

  it('admin formats numbers and dates with the active locale, never a hardcoded es-ES', () => {
    const hits = sources(join(ROOT, 'src/components/admin'))
      .map(read)
      .filter((f) => /['"`]es-ES['"`]/.test(f.code))
      .map((f) => f.rel);
    expect(hits).toEqual([]);
  });

  it('no email is sent from a no-reply address', () => {
    const hits = ['src', 'convex']
      .flatMap((dir) => sources(join(ROOT, dir)))
      .map(read)
      .filter((f) => /no-?reply@/i.test(f.code))
      .map((f) => f.rel);
    expect(hits).toEqual([]);
  });
});

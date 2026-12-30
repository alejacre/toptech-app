// @vitest-environment node
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Agent-facing docs may only point at things that exist, and may not carry a
 * second copy of something code already owns. Each check replaces a sentence
 * that used to ask agents to keep the prose in sync by hand.
 */

const ROOT = resolve(__dirname, '../../..');
const SKIP = new Set([
  'node_modules',
  '.next',
  '.git',
  'worktrees',
  '.tmp',
  'coverage',
  'test-results',
  'playwright-report',
]);

function markdownFiles(dir = ROOT, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) markdownFiles(path, out);
    else if (entry.endsWith('.md')) out.push(path);
  }
  return out;
}

const DOCS = markdownFiles().map((path) => ({ path, rel: relative(ROOT, path), text: readFileSync(path, 'utf8') }));
function codeFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry) || entry === '_generated') continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) codeFiles(path, out);
    else if (/\.(ts|tsx|mjs|js|sh|html)$/.exec(entry)) out.push(path);
  }
  return out;
}
const CODE_FILES = ['src', 'convex', 'tests', 'scripts']
  .flatMap((d) => codeFiles(join(ROOT, d)))
  .map((path) => ({ rel: relative(ROOT, path), text: readFileSync(path, 'utf8') }));
const withoutCode = (text: string) => text.replace(/```[\s\S]*?```/g, '');

describe('agent docs', () => {
  it('relative links resolve to files that exist', () => {
    const broken: string[] = [];
    for (const doc of DOCS) {
      for (const [, target] of withoutCode(doc.text).matchAll(/\]\(([^)\s]+)\)/g)) {
        if (/^(https?:|mailto:|#)/.test(target)) continue;
        const file = decodeURIComponent(target.split('#')[0]);
        if (!existsSync(resolve(dirname(doc.path), file))) broken.push(`${doc.rel} -> ${target}`);
      }
    }
    expect(broken, 'fix or drop these links').toEqual([]);
  });

  it('repo paths named in backticks exist', () => {
    const missing: string[] = [];
    for (const doc of DOCS) {
      for (const [, token] of doc.text.matchAll(
        /`((?:src|convex|docs|scripts|tests|messages|public)\/[\w./[\]()@-]+\.(?:ts|tsx|mjs|md|json|css))`/g,
      )) {
        if (/[*<>]/.test(token)) continue;
        if (!existsSync(join(ROOT, token))) missing.push(`${doc.rel}: ${token}`);
      }
    }
    expect(missing, 'a doc names a file that no longer exists').toEqual([]);
  });

  it('code comments cite only docs that exist', () => {
    // Agents follow these pointers; a dead one sent them looking for a deleted doc.
    const missing = CODE_FILES.flatMap(({ rel, text }) =>
      [...text.matchAll(/docs\/[\w/.-]+\.md/g)]
        .map(([ref]) => ref)
        .filter((ref) => !existsSync(join(ROOT, ref)))
        .map((ref) => `${rel}: ${ref}`),
    );
    expect(missing, 'point the comment at the code or test that owns the rule').toEqual([]);
  });

  it('the steps of `bun run check` live only in package.json', () => {
    const check = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts.check as string;
    expect(check).toContain('bun run typecheck');
    // A doc that lists the steps again drifts from the script (it did, four times).
    const copies = DOCS.filter((doc) =>
      /bun run typecheck && |bun run lint && |bun check --no-script -p convex/.test(doc.text),
    ).map((doc) => doc.rel);
    expect(copies, 'say `bun run check` instead of listing its steps').toEqual([]);
  });
});

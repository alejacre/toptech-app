import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import ts from 'typescript';

// Convex bundles every module under convex/ with its own tsconfig (no `paths`), so an
// `@/` alias anywhere in the import graph, type-only imports included, only fails at
// deploy. Packages that need the Next.js runtime fail there too.
const ROOT = resolve(__dirname, '../../..');
const CONVEX_DIR = join(ROOT, 'convex');
const NEXT_ONLY_PACKAGES = /^(?:next|next-intl|server-only|client-only|react-dom)(?:\/|$)/;
const EXTENSIONS = ['.ts', '.tsx', '.d.ts', '.js', '.mjs', '.json'];

function convexEntryFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '_generated' ? [] : convexEntryFiles(path);
    return /\.tsx?$/.exec(name) !== null && !name.endsWith('.d.ts') ? [path] : [];
  });
}

function resolveRelative(fromFile: string, specifier: string): string | null {
  const base = resolve(dirname(fromFile), specifier.replace(/\.js$/, ''));
  const candidates = [
    base,
    ...EXTENSIONS.map((ext) => base + ext),
    ...EXTENSIONS.map((ext) => join(base, `index${ext}`)),
  ];
  return candidates.find((path) => existsSync(path) && statSync(path).isFile()) ?? null;
}

function packageExists(specifier: string): boolean {
  const name = specifier.startsWith('@') ? specifier.split('/').slice(0, 2).join('/') : specifier.split('/')[0];
  return existsSync(join(ROOT, 'node_modules', name, 'package.json'));
}

/** Every import Convex could not bundle, reached from convex/** (excluding _generated). */
export function bundleProblems(): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  const queue = convexEntryFiles(CONVEX_DIR);
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    if (/\.(?:ts|tsx|js|mjs)$/.exec(file) === null) continue;
    const where = relative(ROOT, file);
    const { importedFiles } = ts.preProcessFile(readFileSync(file, 'utf8'), true, true);
    for (const { fileName: specifier } of importedFiles) {
      if (specifier.startsWith('@/')) {
        problems.push(`${where}: alias import '${specifier}'`);
      } else if (specifier.startsWith('.')) {
        const target = resolveRelative(file, specifier);
        if (target) queue.push(target);
        else problems.push(`${where}: unresolved '${specifier}'`);
      } else if (specifier.startsWith('node:') || builtinModules.includes(specifier)) {
        continue;
      } else if (NEXT_ONLY_PACKAGES.exec(specifier) !== null) {
        problems.push(`${where}: Next.js-only package '${specifier}'`);
      } else if (!packageExists(specifier)) {
        problems.push(`${where}: package '${specifier}' is not installed`);
      }
    }
  }
  return problems;
}

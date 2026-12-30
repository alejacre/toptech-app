// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The migration to OpenAI has no fallback, so a returning Anthropic import is a
 * mistake rather than a decision. The lint rule catches a static import; this
 * catches the forms it cannot see — a dynamic `import()`, a `require`, a bare
 * string handed to a loader — and it fails loudly with the offending paths.
 *
 * Update the allowlist only by deleting from it. It shrinks to nothing when the
 * paid tier finishes its canary and the Anthropic adapter is removed.
 */

const SDK = '@anthropic-ai/sdk';

/** Files still allowed to name the SDK. Only this file, which has to name the string to look for it. */
const ALLOWED = new Set(['tests/unit/lib/ai/no-anthropic-sdk.test.ts']);

const ROOTS = ['src', 'convex', 'tests'];
const SKIP_DIRS = new Set(['node_modules', '_generated', '.next']);

function walk(dir: string, found: string[]): string[] {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      walk(path, found);
      continue;
    }
    if (!/\.(ts|tsx|mts|mjs|js)$/.test(entry)) continue;
    if (ALLOWED.has(path)) continue;
    if (readFileSync(path, 'utf8').includes(SDK)) found.push(path);
  }
  return found;
}

describe('Anthropic SDK containment', () => {
  it('is named nowhere outside the adapter and the tests that mock it', () => {
    const offenders = ROOTS.flatMap((root) => walk(root, []));

    expect(offenders).toEqual([]);
  });

  it('is not a dependency any more', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as Record<string, Record<string, string>>;
    expect(pkg.dependencies?.[SDK]).toBeUndefined();
    expect(pkg.devDependencies?.[SDK]).toBeUndefined();
  });
});

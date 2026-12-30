// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { LOCALES } from '@/i18n/locales';

// Next.js reads the proxy's `config.matcher` statically, so it cannot import
// the locale list; this keeps the literal in step with it.
describe('proxy matcher', () => {
  it('lists exactly the app locales', () => {
    const source = readFileSync(resolve(__dirname, '../../src/proxy.ts'), 'utf8');
    const literal = source.match(/'\/\(([a-z|]+)\)\/:path\*'/)?.[1];
    expect(literal?.split('|')).toEqual([...LOCALES]);
  });
});

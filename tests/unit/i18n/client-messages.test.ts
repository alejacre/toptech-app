// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import es from '../../../messages/es.json';
import {
  AREA_ONLY_NAMESPACES,
  SERVER_ONLY_NAMESPACES,
  areaClientMessages,
  publicClientMessages,
} from '@/i18n/client-messages';

/** Trees that render inside `AreaMessages` (app, admin and B2B layouts). */
const AREA_DIRS = [
  'src/app/[locale]/(app)/',
  'src/app/[locale]/admin/',
  'src/app/[locale]/(b2b)/',
  'src/components/admin/',
  'src/components/b2b/',
];

const sources = readdirSync('src', { recursive: true, encoding: 'utf8' })
  .map((file) => `src/${file}`)
  .filter((file) => /\.(ts|tsx)$/.test(file) && !/\.test\./.test(file));

/** Namespaces a file names in useTranslations/getTranslations, literal prefixes only. */
function namespacesRead(source: string): string[] {
  const found = source.matchAll(
    /(?:useTranslations|getTranslations)\(\s*(?:\{[^}]*namespace:\s*)?['"`]([A-Za-z0-9_]+)/g,
  );
  return [...found].map((match) => match[1]);
}

describe('client message split', () => {
  it('reads area-only namespaces only inside the areas that add them back', () => {
    const offenders = sources.flatMap((file) =>
      AREA_DIRS.some((dir) => file.startsWith(dir))
        ? []
        : namespacesRead(readFileSync(file, 'utf8'))
            .filter((ns) => (AREA_ONLY_NAMESPACES as readonly string[]).includes(ns))
            .map((ns) => `${file}: ${ns}`),
    );
    expect(offenders).toEqual([]);
  });

  it('reads server-only namespaces only from server code', () => {
    const clientSources = sources
      .map((file) => ({ file, source: readFileSync(file, 'utf8') }))
      .filter(({ source }) => /^['"]use client['"]/m.test(source));
    const offenders = clientSources.flatMap(({ file, source }) =>
      namespacesRead(source)
        .filter((ns) => (SERVER_ONLY_NAMESPACES as readonly string[]).includes(ns))
        .map((ns) => `${file}: ${ns}`),
    );
    expect(offenders).toEqual([]);
  });

  it('splits the catalogue without losing or doubling a namespace', () => {
    const publicKeys = Object.keys(publicClientMessages(es));
    const areaKeys = Object.keys(areaClientMessages(es));
    expect(publicKeys.filter((key) => areaKeys.includes(key))).toEqual([]);
    expect([...publicKeys, ...areaKeys, ...SERVER_ONLY_NAMESPACES].sort()).toEqual(Object.keys(es).sort());
  });
});

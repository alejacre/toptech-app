// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import es from '../../../messages/es.json';
import en from '../../../messages/en.json';
import fr from '../../../messages/fr.json';
import it_ from '../../../messages/it.json';

const MESSAGES = { es, en, fr, it: it_ } as Record<string, unknown>;

vi.mock('next-intl/server', () => ({
  getTranslations:
    async ({ locale, namespace }: { locale: string; namespace: string }) =>
    (key: string) =>
      `${namespace}.${key}`
        .split('.')
        .reduce<unknown>((node, part) => (node as Record<string, unknown>)[part], MESSAGES[locale]),
}));
vi.mock('@/components/session/server-session-providers', () => ({ ServerSessionProviders: () => null }));
vi.mock('@/components/b2b/b2b-shell', () => ({ B2BShell: () => null }));
vi.mock('@/components/b2b/b2b-provider', () => ({ B2BWorkspaceProvider: () => null }));
vi.mock('@/components/oauth/consent-view', () => ({ ConsentView: () => null }));

import { generateMetadata as oauthMetadata } from '@/app/[locale]/(session)/oauth/authorize/page';
import { generateMetadata as b2bMetadata } from '@/app/[locale]/(b2b)/layout';
import { generateMetadata as toolsMetadata } from '@/app/[locale]/(app)/tools/layout';

const params = (locale: string) => ({ params: Promise.resolve({ locale }) });

describe('private surfaces metadata', () => {
  it.each([
    ['OAuth consent', oauthMetadata, 'Authorize connection', 'Autorizza la connessione'],
    ['B2B workspace', b2bMetadata, 'Organizations and cohorts', 'Organizzazioni e coorti'],
  ])('%s is noindex, translated, and drops the home canonical and hreflang', async (_name, build, enTitle, itTitle) => {
    const metadata = await build(params('en'));
    expect(metadata.title).toBe(enTitle);
    expect(metadata.robots).toEqual({ index: false, follow: false });
    // An own, empty `alternates` replaces the root layout's home canonical and hreflang.
    expect(metadata.alternates).toEqual({});

    expect((await build(params('it'))).title).toBe(itTitle);
  });
});

describe('tools index metadata', () => {
  it.each([
    ['es', 'Herramientas', 'https://www.toptech.es/tools'],
    ['en', 'Tools', 'https://www.toptech.es/en/tools'],
    ['fr', 'Outils', 'https://www.toptech.es/fr/tools'],
    ['it', 'Strumenti', 'https://www.toptech.es/it/tools'],
  ])('is noindex like its signed-in siblings and titled in %s', async (locale, title, canonical) => {
    const metadata = await toolsMetadata(params(locale));

    expect(metadata.title).toBe(title);
    expect(metadata.description).toEqual(expect.any(String));
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.alternates?.canonical).toBe(canonical);
  });
});

// @vitest-environment node
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BROWSER_SESSION_ROUTES, readsSessionInBrowser } from '@/lib/auth/session-routes';

const PUBLIC_GROUP = path.resolve(__dirname, '../../../../src/app/[locale]/(public)');

describe('statically rendered routes', () => {
  it('lists exactly the pages of the (public) route group', () => {
    const pages = readdirSync(PUBLIC_GROUP, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_'))
      .map((entry) => `/${entry.name}`);
    expect([...BROWSER_SESSION_ROUTES].sort()).toEqual(['/', ...pages].sort());
  });

  it.each([
    ['/', true],
    ['/en', true],
    ['/fr/', true],
    ['/pricing?plan=pro&checkout=1', true],
    ['/it/pricing#faq', true],
    ['/en/diagnostico/completo', true],
    ['/newsletter/confirm?token=x', true],
    ['/applications', false],
    ['/en/auth/login', false],
    ['/pricingx', false],
    ['/admin', false],
    ['/en/resources', false],
  ])('%s reads the session in the browser: %s', (destination, expected) => {
    expect(readsSessionInBrowser(destination)).toBe(expected);
  });
});

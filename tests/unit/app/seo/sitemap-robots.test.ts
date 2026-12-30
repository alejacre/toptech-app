// @vitest-environment node
import { describe, expect, it } from 'vitest';
import robots from '@/app/robots';
import sitemap from '@/app/sitemap';
import { SITE_URL } from '@/lib/seo/localized-metadata';

describe('sitemap', () => {
  const entries = sitemap();

  it('emits only canonical URLs: www host and no prefix for the default locale', () => {
    for (const entry of entries) {
      expect(entry.url.startsWith(`${SITE_URL}/`) || entry.url === SITE_URL).toBe(true);
      expect(entry.url).not.toMatch(/^https:\/\/www\.toptech\.es\/es(\/|$)/);
    }
  });

  it('lists every public tool including the resume builder, once per locale', () => {
    const urls = entries.map((e) => e.url);
    expect(urls).toContain(`${SITE_URL}/resume-builder`);
    expect(urls).toContain(`${SITE_URL}/en/resume-builder`);
    expect(urls).toContain(`${SITE_URL}/pricing`);
    expect(urls).not.toContain(`${SITE_URL}/job-tracker`);
  });

  it('leaves out the signed-in tools index', () => {
    const urls = entries.map((e) => e.url);
    expect(urls).not.toContain(`${SITE_URL}/tools`);
    expect(urls).not.toContain(`${SITE_URL}/en/tools`);
  });

  it('uses a stable lastModified and hreflang alternates per entry', () => {
    const first = sitemap()[0];
    const second = sitemap()[0];
    expect(first.lastModified).toEqual(second.lastModified);
    expect(first.alternates?.languages).toMatchObject({ 'x-default': SITE_URL + '/' });
  });
});

describe('robots', () => {
  const config = robots();
  const rule = Array.isArray(config.rules) ? config.rules[0] : config.rules;
  const disallow = Array.isArray(rule.disallow) ? rule.disallow : [rule.disallow];

  it('blocks private surfaces with and without a locale prefix', () => {
    expect(disallow).toEqual(expect.arrayContaining(['/dashboard', '/en/dashboard', '/fr/admin', '/it/onboarding']));
    expect(disallow).not.toContain('/job-tracker');
  });

  it('blocks the signed-in tools index in every locale', () => {
    expect(disallow).toEqual(expect.arrayContaining(['/tools', '/en/tools', '/fr/tools', '/it/tools']));
  });

  it('points at the www sitemap', () => {
    expect(config.sitemap).toBe(`${SITE_URL}/sitemap.xml`);
  });
});

describe('localizedUrl', () => {
  it('emits the locale home without a trailing slash', async () => {
    const { localizedUrl } = await import('@/lib/seo/localized-metadata');
    expect(localizedUrl('en', '/')).toBe(`${SITE_URL}/en`);
    expect(localizedUrl('es', '/')).toBe(`${SITE_URL}/`);
    expect(localizedUrl('fr', '/pricing')).toBe(`${SITE_URL}/fr/pricing`);
  });
});

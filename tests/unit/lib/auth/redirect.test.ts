// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { getAuthNavigationHref, getPostAuthRedirect, getSafeInternalRedirect } from '@/lib/auth/redirect';

describe('getSafeInternalRedirect', () => {
  it('preserves localized application paths with query strings', () => {
    expect(getSafeInternalRedirect('/fr/organizations/org-1?tab=students')).toBe(
      '/fr/organizations/org-1?tab=students',
    );
  });

  it.each([
    'https://example.com',
    '//example.com',
    '/\\example.com',
    // Dot segments collapse to a protocol-relative path once parsed.
    '/.//example.com',
    '/%2e//example.com',
    '/a/..//example.com',
    '/./\\example.com',
    'organizations/org-1',
    null,
  ])('rejects unsafe redirect %s', (value) => {
    expect(getSafeInternalRedirect(value)).toBe('/job-search');
  });

  // The auth pages render their links and navigate after login from this value.
  it('keeps the destination of a redirect that carries an email parameter, without the address', () => {
    expect(getPostAuthRedirect('/mock-interview?email=ana%40example.com')).toBe('/mock-interview');
    expect(getSafeInternalRedirect('/fr/pricing?plan=pro&Email=ana@example.com#faq')).toBe('/fr/pricing?plan=pro#faq');
  });

  it('uses the internal admin gate as the explicit admin fallback', () => {
    expect(getPostAuthRedirect(null, true)).toBe('/admin/login');
    expect(getPostAuthRedirect('/fr/organizations/org-1', true)).toBe('/fr/organizations/org-1');
  });

  it('preserves safe auth navigation context and drops unsafe destinations', () => {
    expect(
      getAuthNavigationHref('/auth/reset-password', {
        redirect: '/fr/organizations/org-1?tab=students',
        fromAdmin: true,
      }),
    ).toBe('/auth/reset-password?from=admin&redirect=%2Ffr%2Forganizations%2Forg-1%3Ftab%3Dstudents');
    expect(getAuthNavigationHref('/auth/login', { redirect: 'https://example.com' })).toBe('/auth/login');
  });
});

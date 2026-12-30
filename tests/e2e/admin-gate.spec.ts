import { test, expect } from '@playwright/test';

/**
 * The admin shell must be refused on the server for anonymous visitors: no
 * HTML of the admin area is ever sent, only a redirect to the login flow.
 */
test.describe('Admin server gate', () => {
  for (const [path, target] of [
    ['/admin', '/auth/login?from=admin'],
    ['/admin/users', '/auth/login?from=admin'],
    ['/en/admin', '/en/auth/login?from=admin'],
  ] as const) {
    test(`anonymous ${path} is redirected server-side`, async ({ request }) => {
      const res = await request.get(path, { maxRedirects: 0 });
      expect([302, 307, 308]).toContain(res.status());
      expect(res.headers()['location']).toContain(target);
    });
  }
});

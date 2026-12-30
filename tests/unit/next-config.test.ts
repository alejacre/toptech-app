// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import nextConfig from '../../next.config';

/** Headers every route gets, keyed by header name. */
async function globalHeaders(): Promise<Record<string, string>> {
  const rules = await nextConfig.headers!();
  const global = rules.find((r) => r.source === '/(.*)');
  return Object.fromEntries((global?.headers ?? []).map((h) => [h.key, h.value]));
}

/** CSP directive name to its source list, e.g. `frame-ancestors` to `["'none'"]`. */
function cspDirectives(csp: string): Record<string, string[]> {
  return Object.fromEntries(
    csp.split(';').map((directive) => {
      const [name, ...sources] = directive.trim().split(/\s+/);
      return [name, sources];
    }),
  );
}

describe('Next.js server package configuration', () => {
  it('keeps React PDF out of the React Server bundle', () => {
    expect(nextConfig.serverExternalPackages).toContain('@react-pdf/renderer');
    expect(nextConfig.experimental?.optimizePackageImports).not.toContain('@react-pdf/renderer');
  });
});

describe('Next.js security headers', () => {
  it('enforces the CSP and still reports violations to /api/csp-report', async () => {
    const byKey = await globalHeaders();

    expect(byKey['Content-Security-Policy-Report-Only']).toBeUndefined();
    const csp = byKey['Content-Security-Policy'];
    expect(csp).toContain('report-uri /api/csp-report');
    expect(csp).toContain('report-to csp-endpoint');
    expect(byKey['Reporting-Endpoints']).toBe('csp-endpoint="/api/csp-report"');
  });

  it('hides the framework banner and limits the microphone to our own pages', async () => {
    expect(nextConfig.poweredByHeader).toBe(false);
    const policy = (await globalHeaders())['Permissions-Policy'] ?? '';
    expect(policy.split(/,\s*/)).toEqual(expect.arrayContaining(['microphone=(self)', 'camera=()']));
  });

  it('allows the Google Identity Services origins One Tap needs', async () => {
    const directives = cspDirectives((await globalHeaders())['Content-Security-Policy'] ?? '');

    // Google's documented CSP for GIS; without these the prompt fails silently.
    expect(directives['script-src']).toContain('https://accounts.google.com/gsi/client');
    expect(directives['style-src']).toContain('https://accounts.google.com/gsi/style');
    expect(directives['connect-src']).toContain('https://accounts.google.com/gsi/');
    expect(directives['frame-src']).toContain('https://accounts.google.com');
  });

  it('lets the diagnostic result play the segment video (privacy-enhanced YouTube embed)', async () => {
    const directives = cspDirectives((await globalHeaders())['Content-Security-Policy'] ?? '');

    expect(directives['frame-src']).toContain('https://www.youtube-nocookie.com');
    // The embed's own scripts and its thumbnails (i.ytimg.com) load inside the frame; posters may use https images.
    expect(directives['img-src']).toContain('https:');
  });

  // These global headers are all that keeps pages such as the OAuth consent
  // screen (/oauth/authorize) out of third-party frames and off plain HTTP.
  it.each([
    ['X-Frame-Options', 'DENY'],
    ['X-Content-Type-Options', 'nosniff'],
    ['Referrer-Policy', 'strict-origin-when-cross-origin'],
  ])('sends %s: %s on every route', async (key, value) => {
    expect((await globalHeaders())[key]).toBe(value);
  });

  it('pins HSTS for at least a year, subdomains included', async () => {
    const hsts = (await globalHeaders())['Strict-Transport-Security'] ?? '';
    const maxAge = Number(/(?:^|;)\s*max-age=(\d+)/iu.exec(hsts)?.[1]);

    expect(maxAge).toBeGreaterThanOrEqual(31_536_000);
    expect(hsts.split(/;\s*/u)).toContain('includeSubDomains');
  });

  it.each([
    // No site may frame any page (clickjacking on OAuth consent, billing, settings).
    ['frame-ancestors', ["'none'"]],
    // No plugin content, and no injected <base> tag can re-point relative script URLs.
    ['object-src', ["'none'"]],
    ['base-uri', ["'self'"]],
    // Anything without its own directive falls back to same-origin only.
    ['default-src', ["'self'"]],
  ])('locks the CSP %s directive to %j', async (name, sources) => {
    const directives = cspDirectives((await globalHeaders())['Content-Security-Policy'] ?? '');
    expect(directives[name]).toEqual(sources);
  });
});

describe('Next.js image optimizer', () => {
  // With dangerouslyAllowSVG off the optimizer rejects SVG upstreams before they
  // reach sharp (GHSA-2464); with dangerouslyAllowLocalIP off it will not fetch
  // private-network addresses on the server's behalf.
  it('keeps the dangerous optimizer switches off', () => {
    expect(nextConfig.images?.dangerouslyAllowSVG).not.toBe(true);
    expect(nextConfig.images?.dangerouslyAllowLocalIP).not.toBe(true);
  });

  it('only proxies exact HTTPS hosts on the default port', () => {
    const patterns = nextConfig.images?.remotePatterns ?? [];
    expect(patterns.length).toBeGreaterThan(0);

    for (const pattern of patterns) {
      const { protocol, hostname, port } =
        pattern instanceof URL
          ? { protocol: pattern.protocol.replace(/:$/u, ''), hostname: pattern.hostname, port: pattern.port }
          : pattern;
      expect(protocol).toBe('https');
      // No `*` or `**`: a wildcard host lets anyone use the optimizer as a proxy.
      expect(hostname).toMatch(/^[a-z0-9.-]+$/u);
      expect(port ?? '').toBe('');
    }
  });

  describe('uploaded profile images', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.resetModules();
    });

    async function remotePatternsFor(convexUrl: string | undefined) {
      vi.stubEnv('NEXT_PUBLIC_CONVEX_URL', convexUrl);
      vi.resetModules();
      const { default: config } = await import('../../next.config');
      return config.images?.remotePatterns ?? [];
    }

    it("allows the storage path of the build's own Convex deployment", async () => {
      const patterns = await remotePatternsFor('https://example-deployment-123.convex.cloud');

      expect(patterns).toContainEqual({
        protocol: 'https',
        hostname: 'example-deployment-123.convex.cloud',
        pathname: '/api/storage/**',
      });
    });

    it('allows no Convex host when NEXT_PUBLIC_CONVEX_URL is unset', async () => {
      const patterns = await remotePatternsFor(undefined);
      const hostnames = patterns.map((pattern) => pattern.hostname);

      expect(hostnames.some((hostname) => hostname.includes('convex'))).toBe(false);
    });
  });
});

describe('Next.js legacy redirects', () => {
  it('redirects legacy tool routes for the default locale and for prefixed locales', async () => {
    const redirects = await nextConfig.redirects!();
    const sources = redirects.map((r) => r.source);
    expect(sources).toEqual(
      expect.arrayContaining([
        '/personal-brand',
        '/personal-brand/:path*',
        '/:locale(en|fr|it)/personal-brand',
        '/:locale(en|fr|it)/salary-radar/:path*',
        '/:locale(en|fr|it)/job-tracker',
      ]),
    );
    const prefixed = redirects.find((r) => r.source === '/:locale(en|fr|it)/personal-brand/:path*');
    expect(prefixed?.destination).toBe('/:locale/brand-boost/:path*');
    const legacyTools = redirects.filter((r) => /personal-brand|salary-radar|job-tracker/.test(r.source));
    expect(legacyTools.every((r) => r.permanent)).toBe(true);
  });
});

// Coaching may come back: the retired /oferta and /profile/sessions redirect temporarily (307).
describe('Next.js redirects of the retired coaching pages', () => {
  it('sends /oferta to the Pro plan in every locale, temporarily, keeping the query', async () => {
    const redirects = await nextConfig.redirects!();
    const offer = redirects.filter((r) => r.source.includes('oferta'));
    expect(offer.map(({ source, destination }) => [source, destination])).toEqual([
      ['/oferta/:path*', '/pricing?plan=pro'],
      ['/es/oferta/:path*', '/pricing?plan=pro'],
      ['/:locale(en|fr|it)/oferta/:path*', '/:locale/pricing?plan=pro'],
    ]);
    expect(offer.every((r) => r.permanent === false)).toBe(true);
    // Next.js merges the request query (utm_*) into a destination that has its own (checked live in e2e).
    expect(offer.every((r) => !('has' in r) && !('missing' in r))).toBe(true);
  });

  it('sends the old sessions page to the plan page, temporarily', async () => {
    const redirects = await nextConfig.redirects!();
    const sessions = redirects.filter((r) => r.source.includes('profile/sessions'));
    expect(sessions.map(({ source, destination }) => [source, destination])).toEqual([
      ['/profile/sessions', '/profile/plan'],
      ['/es/profile/sessions', '/profile/plan'],
      ['/:locale(en|fr|it)/profile/sessions', '/:locale/profile/plan'],
    ]);
    expect(sessions.every((r) => r.permanent === false)).toBe(true);
  });
});

// /es/auth answered 404: the real pages are /auth/login and /auth/signup.
describe('Next.js /auth alias', () => {
  it('sends /auth to the login page in every locale, keeping the query', async () => {
    const redirects = await nextConfig.redirects!();
    const auth = redirects.filter((r) => /\/auth$/.test(r.source));
    expect(auth.map(({ source, destination }) => [source, destination])).toEqual([
      ['/auth', '/auth/login'],
      ['/es/auth', '/auth/login'],
      ['/:locale(en|fr|it)/auth', '/:locale/auth/login'],
    ]);
    // Next.js forwards the query string unless the destination sets its own.
    expect(auth.every((r) => !r.destination.includes('?'))).toBe(true);
    // Only the bare path: /auth/login and /auth/signup must not match.
    expect(redirects.some((r) => /\/auth\/:/.test(r.source))).toBe(false);
  });
});

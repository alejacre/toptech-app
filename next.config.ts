import type { NextConfig } from 'next';
import createNextIntlPlugin from 'next-intl/plugin';
import { createRequire } from 'node:module';
import path from 'node:path';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

/**
 * Convex Auth's React `AuthProvider`, which the package does not export
 * (src/lib/auth/browser-session-auth-provider.tsx). Resolved from the package's own
 * `./react` entry, so it is the same file, and the same React context, the exported
 * hooks use; `bun run check:static-pages` checks a build ships one copy. Kept in step
 * with tests/bun-preload.mjs and tsconfig.json `paths`.
 */
const CONVEX_AUTH_REACT_CLIENT = 'convex-auth-internal/react-client';
const convexAuthReactClient = path.join(
  path.dirname(createRequire(path.join(process.cwd(), 'package.json')).resolve('@convex-dev/auth/react')),
  'client.js',
);

// Uploaded avatars are served from this build's Convex file storage. Allow only
// that exact host: `*.convex.cloud` would let the optimizer proxy any deployment.
const CONVEX_HOST = process.env.NEXT_PUBLIC_CONVEX_URL ? new URL(process.env.NEXT_PUBLIC_CONVEX_URL).hostname : null;

/**
 * Third parties the app actually talks to: Convex (HTTP + WebSocket), PostHog
 * EU, Microsoft Clarity, Vercel Analytics/Speed Insights, YouTube (VSL),
 * Google avatars, Google Identity Services (One Tap: script, style, FedCM
 * endpoints and the accounts.google.com frame), Stripe checkout redirects.
 * `unsafe-inline`/`unsafe-eval` are required by Next.js runtime scripts and
 * next-themes until nonces are wired; the policy still pins every external
 * origin.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://va.vercel-scripts.com https://*.posthog.com https://*.clarity.ms https://www.youtube-nocookie.com https://www.youtube.com https://accounts.google.com/gsi/client",
  "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://*.convex.cloud wss://*.convex.cloud https://*.convex.site https://*.posthog.com https://*.clarity.ms https://vitals.vercel-insights.com https://va.vercel-scripts.com https://accounts.google.com/gsi/",
  'frame-src https://www.youtube-nocookie.com https://www.youtube.com https://accounts.google.com https://checkout.stripe.com',
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self' https://checkout.stripe.com https://accounts.google.com",
  "frame-ancestors 'none'",
  // Violations land in `errorLogs` (feature `csp`) through /api/csp-report.
  // `report-to` is the Reporting API (needs the Reporting-Endpoints header
  // below); `report-uri` is the legacy fallback for browsers without it.
  'report-uri /api/csp-report',
  'report-to csp-endpoint',
].join('; ');

const REPORTING_ENDPOINTS = 'csp-endpoint="/api/csp-report"';

const nextConfig: NextConfig = {
  // No `X-Powered-By: Next.js` banner (audit S-26).
  poweredByHeader: false,
  // React PDF's reconciler needs the standard React runtime. Bundling it into
  // a Route Handler resolves React's server build and breaks at runtime.
  serverExternalPackages: ['@react-pdf/renderer'],
  webpack: (config: { resolve: { alias: Record<string, string | false | string[]> } }) => {
    config.resolve.alias[`${CONVEX_AUTH_REACT_CLIENT}$`] = convexAuthReactClient;
    return config;
  },
  turbopack: {
    resolveAlias: { [CONVEX_AUTH_REACT_CLIENT]: `./${path.relative(process.cwd(), convexAuthReactClient)}` },
  },
  experimental: {
    optimizePackageImports: ['framer-motion', 'lucide-react'],
  },
  images: {
    formats: ['image/avif', 'image/webp'],
    remotePatterns: [
      { protocol: 'https', hostname: 'lh3.googleusercontent.com' },
      { protocol: 'https', hostname: 'media.licdn.com' },
      ...(CONVEX_HOST ? [{ protocol: 'https' as const, hostname: CONVEX_HOST, pathname: '/api/storage/**' }] : []),
    ],
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
          // Enforced; blocks are still
          // reported, so new violations keep landing in errorLogs.
          { key: 'Content-Security-Policy', value: CONTENT_SECURITY_POLICY },
          { key: 'Reporting-Endpoints', value: REPORTING_ENDPOINTS },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          // Only our own pages (voice answers, mock interview) may use the microphone,
          // never an embedded frame; nothing needs the rest (audit S-26).
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(self), geolocation=(), payment=(), usb=()' },
        ],
      },
      {
        source: '/images/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' }],
      },
      {
        source: '/fonts/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
    ];
  },
  async redirects() {
    // Legacy tool routes. localePrefix is `as-needed`, so each must match both
    // the bare (es) path and the `/en|fr|it` prefixed variants.
    const legacy: { from: string; to: string; keepPath?: boolean }[] = [
      { from: 'personal-brand', to: 'brand-boost', keepPath: true },
      { from: 'salary-radar', to: 'salary', keepPath: true },
      { from: 'job-tracker', to: 'roadmap' },
    ];
    // /auth has no page of its own; /es/auth must match before next-intl
    // strips the default locale. The query string carries over.
    const authAlias = [
      { source: '/auth', destination: '/auth/login', permanent: true },
      { source: '/es/auth', destination: '/auth/login', permanent: true },
      { source: '/:locale(en|fr|it)/auth', destination: '/:locale/auth/login', permanent: true },
    ];
    // The retired coaching offer (/oferta, 24/11/2026) now sells the Pro plan on /pricing;
    // the query string (utm_*) carries over. Temporary (307): coaching may come back.
    const retiredOffer = [
      { source: '/oferta/:path*', destination: '/pricing?plan=pro', permanent: false },
      { source: '/es/oferta/:path*', destination: '/pricing?plan=pro', permanent: false },
      { source: '/:locale(en|fr|it)/oferta/:path*', destination: '/:locale/pricing?plan=pro', permanent: false },
      // Old purchase emails link the retired "Sesiones con Laura" page.
      { source: '/profile/sessions', destination: '/profile/plan', permanent: false },
      { source: '/es/profile/sessions', destination: '/profile/plan', permanent: false },
      { source: '/:locale(en|fr|it)/profile/sessions', destination: '/:locale/profile/plan', permanent: false },
    ];
    return [
      ...authAlias,
      ...retiredOffer,
      ...legacy.flatMap(({ from, to, keepPath }) => [
        { source: `/${from}`, destination: `/${to}`, permanent: true },
        { source: `/${from}/:path*`, destination: keepPath ? `/${to}/:path*` : `/${to}`, permanent: true },
        { source: `/:locale(en|fr|it)/${from}`, destination: `/:locale/${to}`, permanent: true },
        {
          source: `/:locale(en|fr|it)/${from}/:path*`,
          destination: keepPath ? `/:locale/${to}/:path*` : `/:locale/${to}`,
          permanent: true,
        },
      ]),
    ];
  },
};

export default withNextIntl(nextConfig);

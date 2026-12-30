type Env = Record<string, string | undefined>;

/**
 * Launch gate for the career diagnostic (page, landing link and API route).
 * Server-side only. `CAREER_DIAGNOSTIC_ENABLED` set to `true` or `false`
 * decides; unset, it is on for Vercel previews and `next dev` and off
 * everywhere else, production included, so it fails closed. The result links
 * to the Pro plan on /pricing, which is always on sale, so no other flag applies.
 *
 * The /diagnostico pages are prerendered, so for them this is decided at build time
 * (their 404 or page is baked in); the API route still decides per request. Changing
 * the variable on Vercel needs a redeploy either way, which rebuilds the pages.
 */
export function isCareerDiagnosticEnabled(env: Env = process.env): boolean {
  const explicit = env.CAREER_DIAGNOSTIC_ENABLED;
  if (explicit === 'true') return true;
  if (explicit === 'false') return false;
  if (env.VERCEL_ENV) return env.VERCEL_ENV === 'preview' || env.VERCEL_ENV === 'development';
  return env.NODE_ENV === 'development';
}

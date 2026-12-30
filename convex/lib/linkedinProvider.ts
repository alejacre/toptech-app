import LinkedIn from '@auth/core/providers/linkedin';
import { deploymentEnv } from './deploymentEnv';
import { emailVerifiedClaim } from './emailVerifiedClaim';

export const LINKEDIN_PROVIDER_ID = 'linkedin';

/**
 * LinkedIn's ID token carries `email_verified`, but Convex Auth's default
 * profile mapping drops it. Keep it so an unverified LinkedIn address cannot
 * create or link an account (see `createOrUpdateAuthUser`).
 */
export function linkedinProfile(claims: Record<string, unknown>) {
  return {
    id: String(claims.sub),
    name: typeof claims.name === 'string' ? claims.name : undefined,
    email: typeof claims.email === 'string' ? claims.email : undefined,
    image: typeof claims.picture === 'string' ? claims.picture : undefined,
    emailVerified: emailVerifiedClaim(claims.email_verified, { stringBooleans: true }),
  };
}

/** Convex Auth reads `AUTH_LINKEDIN_ID` and `AUTH_LINKEDIN_SECRET`. */
export const linkedinProvider = LinkedIn({ profile: linkedinProfile });

/**
 * Server-side launch gate, default off (same pattern as One Tap):
 * `LINKEDIN_AUTH_ENABLED` must be the exact string `true` and both app
 * credentials must exist. The Vercel flag `NEXT_PUBLIC_LINKEDIN_AUTH_ENABLED`
 * only hides or shows the button.
 */
export function isLinkedInAuthEnabled(): boolean {
  const vars = deploymentEnv;
  return vars.LINKEDIN_AUTH_ENABLED === 'true' && Boolean(vars.AUTH_LINKEDIN_ID) && Boolean(vars.AUTH_LINKEDIN_SECRET);
}

/**
 * Shows "Continue with LinkedIn". It only hides the button: the server gate is
 * `isLinkedInAuthEnabled` in convex/lib/linkedinProvider.ts. Rollout order:
 * Convex first, then
 * `NEXT_PUBLIC_LINKEDIN_AUTH_ENABLED=true` in Vercel.
 */
export function isLinkedInAuthEnabled(
  flag: string | undefined = process.env.NEXT_PUBLIC_LINKEDIN_AUTH_ENABLED,
): boolean {
  return flag === 'true';
}

/**
 * Server-side decision for the `/admin/(protected)` layout. Every Convex admin
 * function already enforces `requireAdmin`, so this is about never rendering
 * the admin shell (or shipping its bundles) to non-admins, not about data.
 */
export type AdminGateDecision = { kind: 'allow' } | { kind: 'redirect'; href: string };

export function resolveAdminGate(
  user: { isAdmin?: boolean } | null | undefined,
  authenticated: boolean,
): AdminGateDecision {
  if (!authenticated || !user) return { kind: 'redirect', href: '/auth/login?from=admin' };
  if (!user.isAdmin) return { kind: 'redirect', href: '/admin/login' };
  return { kind: 'allow' };
}

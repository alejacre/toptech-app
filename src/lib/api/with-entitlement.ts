import { NextResponse } from 'next/server';
import type { UserEntitlements } from '@/lib/types';
import type { AuthContext } from './with-auth';
import { PLAN_LIMIT_CODE } from './api-error';
import { api } from '../../../convex/_generated/api';

type FeatureKey = keyof UserEntitlements['remainingByFeature'];

/**
 * The caller's entitlements when `feature` has a use left, else the response to
 * send: 503 when they cannot be read, 403 with the plan-limit code when the
 * plan's uses are spent. `prepaid` is a request an earlier job already paid for
 * (the rewrite after a resume questions job): it passes with no use left, and
 * Convex still verifies the prepayment before creating the job.
 */
export async function checkEntitlement(
  auth: Pick<AuthContext, 'convex'>,
  feature: FeatureKey,
  options: { prepaid?: boolean } = {},
): Promise<{ ok: true; entitlements: UserEntitlements } | { ok: false; response: Response }> {
  let entitlements: UserEntitlements;
  try {
    entitlements = await auth.convex.query(api.billing.getMyEntitlements, {});
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { success: false, error: 'No se pudieron verificar los permisos. Intenta de nuevo.' },
        { status: 503 },
      ),
    };
  }

  // null = unlimited (premium), number <= 0 = exhausted
  const remaining = entitlements.remainingByFeature?.[feature];
  if (typeof remaining === 'number' && remaining <= 0 && !options.prepaid) {
    return {
      ok: false,
      response: NextResponse.json(
        // `error` stays for older clients; current ones translate `code`.
        { success: false, code: PLAN_LIMIT_CODE, error: 'Esta herramienta no está disponible en tu plan actual.' },
        { status: 403 },
      ),
    };
  }
  return { ok: true, entitlements };
}

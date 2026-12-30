import { useConvexAuth, useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';
import { UI_TO_BILLING_KEY } from '@/lib/tool-catalogue';
import type { FeatureKey } from '@/lib/constants/design-tokens';

export function useEntitlements() {
  const { isAuthenticated } = useConvexAuth();
  return useQuery(api.billing.getMyEntitlements, isAuthenticated ? {} : 'skip');
}

export function useFeatureRemaining(uiKey: FeatureKey): number | null | undefined {
  const entitlements = useEntitlements();
  const billingKey = UI_TO_BILLING_KEY[uiKey];
  if (!billingKey) return null;
  if (!entitlements) return undefined;
  return entitlements.remainingByFeature[billingKey];
}

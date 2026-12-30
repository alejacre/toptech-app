import type { StatusColorKey } from '@/lib/constants/design-tokens';
import type { PercentileCategory } from '@/lib/types';

/** Status tone for each percentile band the AI returns (CV Roast, Mock Interview). */
export const PERCENTILE_TONES: Record<PercentileCategory, StatusColorKey> = {
  very_competitive: 'success',
  competitive: 'warning',
  needs_improvement: 'warning',
  needs_rework: 'danger',
};

import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { STATUS_COLORS } from '@/lib/constants/design-tokens';

const IMPACT = {
  critical: { labelKey: 'critical', tone: STATUS_COLORS.danger.text },
  high: { labelKey: 'high', tone: STATUS_COLORS.warning.text },
  medium: { labelKey: 'medium', tone: 'text-muted-foreground' },
  low: { labelKey: 'low', tone: 'text-muted-foreground' },
} as const;

/** How much a suggested change matters, in words. An unknown value reads as medium. */
export function ImpactLabel({ impact }: { impact: string }) {
  const t = useTranslations('tools.common.impact');
  const { labelKey, tone } = IMPACT[impact.toLowerCase() as keyof typeof IMPACT] ?? IMPACT.medium;
  return <span className={cn('shrink-0 text-xs', tone)}>{t(labelKey)}</span>;
}

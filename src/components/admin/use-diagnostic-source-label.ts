import { useTranslations } from 'next-intl';

/** `(referral: <host>)`, as `diagnosticSourceLabel` writes it. */
const REFERRAL = /^\(referral: ([a-z0-9.-]+)\)$/;

/**
 * Words for a career diagnostic traffic source (`diagnosticSourceLabel` in
 * `src/lib/career-diagnostic/origin.ts`): a direct visit, a referring site,
 * the `(other)` bucket the funnel counters fold rare sources into, or the
 * UTM source as is. The funnel panel and the lead sheet share it.
 */
export function useDiagnosticSourceLabel(): (source: string) => string {
  const t = useTranslations('admin.diagnosticLeads');
  return (source) => {
    if (source === '(direct)') return t('funnel.direct');
    if (source === '(other)') return t('funnel.other');
    const referral = REFERRAL.exec(source);
    return referral ? t('funnel.referral', { host: referral[1] }) : source;
  };
}

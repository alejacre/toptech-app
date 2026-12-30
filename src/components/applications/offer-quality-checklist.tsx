'use client';

import { CheckCircle2, CircleDashed } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { offerChecks } from '@/lib/job-discovery/matching';
import { cn } from '@/lib/utils';

/**
 * Live, providerless quality check of an offer while it is being added: no AI,
 * no network, no score. It replaces the separate "Evaluate an offer" form, so
 * reviewing and saving an offer happen in one place.
 */
export function OfferQualityChecklist({ description, url }: { description: string; url: string }) {
  const t = useTranslations('jobDiscovery');
  const trimmed = description.trim();
  if (!trimmed) return null;

  const checks = offerChecks(trimmed, url);

  return (
    <section aria-label={t('result.checklistTitle')}>
      <p className="text-sm font-bold text-foreground">{t('result.checklistTitle')}</p>
      <ul className="mt-2 space-y-1.5">
        {checks.map((check) => {
          const present = check.state === 'present';
          const Icon = present ? CheckCircle2 : CircleDashed;
          const label =
            check.code === 'descriptionDetail'
              ? t(present ? 'result.descriptionDetailPresent' : 'result.descriptionDetailMissing', {
                  count: check.wordCount,
                  minimum: check.minimumWordCount,
                })
              : t(present ? 'result.referencePresent' : 'result.referenceMissing');
          return (
            <li key={check.code} className="flex items-start gap-2 text-xs text-foreground">
              <Icon
                className={cn('mt-0.5 size-3.5 shrink-0', present ? 'text-success' : 'text-warning')}
                aria-hidden="true"
              />
              <span>{label}</span>
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">{t('privacyNote')}</p>
    </section>
  );
}

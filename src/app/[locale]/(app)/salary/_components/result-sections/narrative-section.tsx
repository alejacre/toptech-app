'use client';

import { useTranslations } from 'next-intl';

type NarrativeSectionProps = {
  narrative?: string;
  equityContext?: string;
  disclaimer?: string;
};

export function NarrativeSection({ narrative, equityContext, disclaimer }: NarrativeSectionProps): React.ReactNode {
  const t = useTranslations('tools.salary.results');

  return (
    <div className="space-y-6">
      {narrative && <p className="whitespace-pre-line leading-relaxed text-foreground">{narrative}</p>}
      {equityContext && (
        <div>
          <h3 className="mb-1 font-bold text-foreground">{t('equityContext')}</h3>
          <p className="leading-relaxed text-foreground">{equityContext}</p>
        </div>
      )}
      {disclaimer && <p className="text-xs text-muted-foreground">{disclaimer}</p>}
    </div>
  );
}

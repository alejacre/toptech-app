'use client';

import { useTranslations } from 'next-intl';
import { ChevronRight } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { NAV_CATEGORIES } from '@/lib/tool-catalogue';
import { APP_NAV_TRANSITION } from '@/components/shell/utils';

/** Every tool grouped by phase: the page behind the mobile "Herramientas" tab. */
export default function ToolsPage(): React.ReactElement {
  const t = useTranslations('nav');
  const tJourney = useTranslations('dashboard.journey');
  const tShell = useTranslations('shell.bottomNav');

  return (
    <div className="container mx-auto max-w-2xl px-4 py-6 md:py-8">
      <h1 className="font-display text-2xl font-extrabold tracking-tight text-foreground">{tShell('tools')}</h1>
      <div className="mt-6 space-y-6">
        {NAV_CATEGORIES.map((category) => (
          <section key={category.labelKey} aria-labelledby={`tools-${category.labelKey}`}>
            <h2 id={`tools-${category.labelKey}`} className="mb-2 text-sm font-bold text-muted-foreground">
              {tJourney(category.labelKey as Parameters<typeof tJourney>[0])}
            </h2>
            <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
              {category.tools.map((tool) => (
                <li key={tool.href}>
                  <Link
                    href={tool.href}
                    transitionTypes={APP_NAV_TRANSITION}
                    className="flex min-h-14 items-center gap-3 px-4 text-base text-foreground transition-colors hover:bg-secondary/80"
                  >
                    <tool.icon className="size-5 shrink-0 text-accent-link" aria-hidden="true" />
                    <span className="flex-1">{t(tool.labelKey as Parameters<typeof t>[0])}</span>
                    <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

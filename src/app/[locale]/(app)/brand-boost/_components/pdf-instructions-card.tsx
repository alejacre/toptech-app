'use client';

import { ChevronDown, ExternalLink } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';

const STEPS = ['step1', 'step2', 'step3'] as const;

/** How to get the PDF this tool reads, folded until someone needs it. */
export function PDFInstructionsCard() {
  const t = useTranslations('tools.brandBoost.pdfInstructions');

  return (
    <details className="group rounded-lg border border-border bg-card">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg px-4 py-3 text-foreground transition-colors hover:bg-secondary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        {t('title')}
        <ChevronDown
          className="size-5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <div className="space-y-4 px-4 pb-4 text-sm">
        <ol className="list-decimal space-y-1 pl-5 text-foreground marker:text-muted-foreground">
          {STEPS.map((step) => (
            <li key={step}>{t(step)}</li>
          ))}
        </ol>
        <p className="text-muted-foreground">
          {t('desktopOnly')}{' '}
          <a
            href="https://www.linkedin.com/help/linkedin/answer/a541960"
            target="_blank"
            rel="noopener noreferrer"
            className="text-accent-link underline underline-offset-2"
          >
            {t('officialGuide')}
          </a>
        </p>
        <Button asChild variant="outline">
          <a href="https://www.linkedin.com/in/" target="_blank" rel="noopener noreferrer">
            {t('openLinkedIn')}
            <ExternalLink className="size-4" aria-hidden="true" />
          </a>
        </Button>
      </div>
    </details>
  );
}

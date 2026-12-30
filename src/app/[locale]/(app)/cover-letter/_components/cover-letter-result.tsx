'use client';

import { m } from 'framer-motion';
import { Copy, Check, Printer, RotateCcw } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import type { FunctionReturnType } from 'convex/server';
import type { api } from '../../../../../../convex/_generated/api';
import { Button } from '@/components/ui/button';
import { ResultsHeader } from '@/components/shared/results-header';
import { DownloadPdfButton } from '@/components/shared/download-pdf-button';
import { useCopyFeedback } from '@/hooks/use-copy-feedback';
import { cn } from '@/lib/utils';
import type { Locale } from '@/i18n/routing';

type CoverLetterRow = NonNullable<FunctionReturnType<typeof api.coverLetters.getById>>;

interface CoverLetterResultProps {
  letter: CoverLetterRow;
  onReset: () => void;
  /** Below the PDF download (next steps, link prompt). */
  children?: React.ReactNode;
}

function InsightList({ title, points }: { title: string; points: string[] }) {
  if (points.length === 0) return null;
  return (
    <section>
      <h2 className="mb-2 font-display text-base font-bold text-foreground">{title}</h2>
      <ul className="list-disc space-y-1.5 pl-5 text-sm text-foreground marker:text-muted-foreground">
        {points.map((point, index) => (
          <li key={index}>{point}</li>
        ))}
      </ul>
    </section>
  );
}

/** A saved cover letter with its matches and suggestions. */
export function CoverLetterResult({ letter, onReset, children }: CoverLetterResultProps) {
  const t = useTranslations('tools.coverLetter');
  const locale = useLocale() as Locale;
  const { copied, copy } = useCopyFeedback<true>();
  const result = { letter: letter.letter, keyMatches: letter.keyMatches, suggestions: letter.suggestions };
  const hasInsights = result.keyMatches.length > 0 || result.suggestions.length > 0;

  return (
    <m.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="space-y-4">
      <ResultsHeader title="Cover Letter" />

      <div className="flex items-center gap-2 justify-between">
        <Button variant="ghost" size="sm" onClick={onReset} className="gap-1.5 text-muted-foreground">
          <RotateCcw className="size-3.5" />
          {t('form.reset')}
        </Button>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => void copy(result.letter, true)} className="gap-1.5">
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            {copied ? t('result.copied') : t('result.copy')}
          </Button>
          <Button variant="outline" size="sm" onClick={() => window.print()} className="gap-1.5">
            <Printer className="size-3.5" />
            {t('result.print')}
          </Button>
        </div>
      </div>

      <div className={cn('gap-8', hasInsights && 'lg:grid lg:grid-cols-[1fr_280px]')}>
        <article
          aria-label={t('result.letter')}
          className="whitespace-pre-wrap break-words rounded-lg border border-border bg-card p-5 leading-relaxed text-foreground md:p-6"
        >
          {result.letter}
        </article>

        {hasInsights && (
          <div className="mt-6 space-y-6 lg:mt-0">
            <InsightList title={t('result.keyMatches')} points={result.keyMatches} />
            <InsightList title={t('result.suggestions')} points={result.suggestions} />
          </div>
        )}
      </div>
      <DownloadPdfButton
        kind="coverLetter"
        payload={{ result, company: letter.company, role: letter.role, locale }}
        filename={`cover-letter-${letter.company || letter.role}`}
      />
      {children}
    </m.div>
  );
}

'use client';

import { useLocale, useTranslations } from 'next-intl';
import { ArrowRight } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { getIntlLocale } from '@/lib/utils/locale';
import type { Id } from '../../../../../../convex/_generated/dataModel';

export interface ResumeDocumentSummary {
  id: Id<'resumeDocuments'>;
  title: string;
  name: string | null;
  jobApplicationId: Id<'jobApplications'> | null;
  parentDocumentId: Id<'resumeDocuments'> | null;
  updatedAt: number;
}

export function ResumeDocumentsList({ documents }: { documents: ResumeDocumentSummary[] }) {
  const t = useTranslations('tools.resumeBuilder.documents');
  const locale = useLocale();
  const dateFormat = new Intl.DateTimeFormat(getIntlLocale(locale), { dateStyle: 'medium' });

  return (
    <section aria-labelledby="resume-documents-title" className="space-y-3">
      <h2 id="resume-documents-title" className="font-display text-lg font-bold text-foreground">
        {t('title')}
      </h2>
      <ul className="grid gap-2 sm:grid-cols-2">
        {documents.map((doc) => (
          <li key={doc.id}>
            <Link
              href={`/resume-builder/${doc.id}`}
              className="group flex h-full items-center gap-3 rounded-lg border border-border bg-card p-4 transition-colors hover:border-accent/60"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-foreground">{doc.title}</span>
                <span className="flex flex-wrap gap-x-4 text-xs text-muted-foreground">
                  <span>{t('updated', { date: dateFormat.format(doc.updatedAt) })}</span>
                  {doc.parentDocumentId && <span>{t('variantOf')}</span>}
                  {doc.jobApplicationId && <span>{t('forJob')}</span>}
                </span>
              </span>
              <ArrowRight
                className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                aria-hidden
              />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

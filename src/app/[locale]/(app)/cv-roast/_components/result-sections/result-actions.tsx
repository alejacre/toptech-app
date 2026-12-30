'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { DownloadPdfButton } from '@/components/shared/download-pdf-button';
import type { CVRoastResponse } from '@/lib/types';
import type { PdfLocale } from '@/lib/pdf/types';
import type { Id } from '../../../../../../../convex/_generated/dataModel';

type ResultActionsProps = {
  result: CVRoastResponse;
  targetRole?: string;
  roastId?: Id<'cvRoasts'>;
  resumeDocumentId?: Id<'resumeDocuments'> | null;
  /** The "is this for <company>?" offer, when the roast is not linked yet. */
  linkOffer?: React.ReactNode;
};

/** What to do with the roast, right under the score: Mi CV first, then the PDF. */
export function ResultActions({
  result,
  targetRole,
  roastId,
  resumeDocumentId,
  linkOffer,
}: ResultActionsProps): React.ReactNode {
  const t = useTranslations('tools.cvRoast.results');
  const tMyCv = useTranslations('tools.cvRoast.myCv');
  const locale = useLocale() as PdfLocale;

  return (
    <section aria-label={t('nextActions')} className="space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        {/* Mi CV: creating or editing the document is free; the roast is its natural source */}
        {roastId && (
          <Button asChild size="lg" className="w-full sm:flex-1">
            <Link
              href={resumeDocumentId ? `/resume-builder/${resumeDocumentId}` : `/resume-builder?roastId=${roastId}`}
            >
              {resumeDocumentId ? tMyCv('open') : tMyCv('create')}
            </Link>
          </Button>
        )}
        <div className="w-full sm:flex-1">
          <DownloadPdfButton
            kind="cvRoast"
            payload={{ result, targetRole, locale }}
            filename={`cv-roast-${result.overallScore}`}
          />
        </div>
      </div>
      {linkOffer}
    </section>
  );
}

'use client';

import { useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import type {
  ResumeCareerLevel,
  ResumeDocumentContent,
  ResumeTemplate,
} from '../../../../../../convex/lib/resumeDocumentValidators';
import { saveBlob } from '@/lib/utils/save-blob';

interface DownloadDocxButtonProps {
  content: ResumeDocumentContent;
  title: string;
  locale: string;
  template?: ResumeTemplate;
  careerLevel?: ResumeCareerLevel;
  onDownloaded?: () => void;
}

/**
 * Builds the DOCX in the browser from the document the page already holds, so
 * no CV text leaves the client and there is no server render to rate-limit.
 * Free on every plan, like the ATS PDF: exporting your own document is not an
 * AI assist.
 */
export function DownloadDocxButton({
  content,
  title,
  locale,
  template,
  careerLevel,
  onDownloaded,
}: DownloadDocxButtonProps) {
  const t = useTranslations('tools.resumeBuilder.export');
  const [isGenerating, setIsGenerating] = useState(false);
  const [failed, setFailed] = useState(false);

  const download = async () => {
    if (isGenerating) return;
    setIsGenerating(true);
    setFailed(false);
    try {
      // jszip is ~28 KB gzip: load it on the click, not with the studio page.
      const { buildResumeDocx, resumeDocxFilename } = await import('@/lib/resume/docx');
      const blob = await buildResumeDocx(content, { title, locale, template, careerLevel });
      saveBlob(blob, resumeDocxFilename(`cv-${content.header.name || title}`));
      onDownloaded?.();
    } catch {
      setFailed(true);
    } finally {
      setIsGenerating(false);
    }
  };

  return (
    <div className="w-full space-y-2">
      <Button variant="outline" size="lg" className="w-full gap-2" onClick={download} disabled={isGenerating}>
        {isGenerating ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
        {t('docx')}
      </Button>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {t('docxFailed')}
        </p>
      )}
    </div>
  );
}

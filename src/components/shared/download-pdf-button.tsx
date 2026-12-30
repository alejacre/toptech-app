'use client';

import { Crown, Download, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import { useEntitlements } from '@/hooks/use-entitlements';
import { usePdfDownload } from '@/lib/pdf/use-pdf-download';
import { FREE_PDF_KINDS, type PdfRenderRequest } from '@/lib/pdf/types';

type DownloadPdfButtonProps = PdfRenderRequest & {
  /** Override for the button label (default: generic "Download PDF"). */
  label?: string;
  /** Called once a PDF was handed to the browser. */
  onDownloaded?: () => void;
};

export function DownloadPdfButton({ label, onDownloaded, ...request }: DownloadPdfButtonProps) {
  const t = useTranslations('tools.common.pdf');
  const entitlements = useEntitlements();
  const { downloadPdf, isGenerating, errorCode } = usePdfDownload();

  const isPaid = entitlements?.planCode !== 'free';

  if (entitlements && !isPaid && !FREE_PDF_KINDS.has(request.kind)) {
    return (
      <Button asChild variant="outline" size="lg" className="w-full gap-2 border-accent/30 text-accent-link">
        <Link href="/pricing">
          <Crown className="size-4" />
          {t('upgradeCta')}
        </Link>
      </Button>
    );
  }

  return (
    <div className="w-full space-y-2">
      <Button
        variant="outline"
        size="lg"
        className="w-full gap-2"
        onClick={async () => {
          const ok = await downloadPdf(request);
          if (ok) onDownloaded?.();
        }}
        disabled={isGenerating || !entitlements}
      >
        {isGenerating ? (
          <>
            <Loader2 className="size-4 animate-spin" />
            {t('generating')}
          </>
        ) : (
          <>
            <Download className="size-4" />
            {label ?? t('download')}
          </>
        )}
      </Button>
      {errorCode && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${errorCode}`)}
        </p>
      )}
    </div>
  );
}

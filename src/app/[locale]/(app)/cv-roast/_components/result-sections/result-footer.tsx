'use client';

import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { ContextualFeedback } from '@/components/shared/contextual-feedback';

type ResultFooterProps = {
  isHistoryView?: boolean;
  onReset?: () => void;
  analysisId?: string;
};

/** Under the roast: feedback on a fresh one, and where to go from here. */
export function ResultFooter({ isHistoryView = false, onReset, analysisId }: ResultFooterProps): React.ReactNode {
  const t = useTranslations('tools.cvRoast.results');
  const tButtons = useTranslations('common.buttons');

  return (
    <div className="space-y-4">
      {!isHistoryView && <ContextualFeedback feature="cvRoast" analysisId={analysisId} />}

      <div className="flex flex-wrap gap-3">
        <Button onClick={onReset} variant="outline" size="lg" className="min-w-[140px] flex-1">
          {isHistoryView ? t('backToDashboard') : tButtons('analyzeAnother')}
        </Button>
        <Button asChild variant="outline" size="lg" className="min-w-[150px] flex-1">
          {isHistoryView ? <Link href="/cv-roast">{t('newAnalysis')}</Link> : <Link href="/salary">Salary Radar</Link>}
        </Button>
      </div>
    </div>
  );
}

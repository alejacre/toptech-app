'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { companyLabel } from '@/lib/voice-interview/companies';

interface PendingAnalysis {
  sessionId: string;
  /** Company enum as stored on the session. */
  company: string;
  companyName?: string;
  role: string;
}

interface PendingReportCardProps {
  pending: PendingAnalysis;
  onPrepare: (sessionId: string) => void;
}

/** One-line reminder of a finished call that still has no report (e.g. the user left mid-analysis). */
export function PendingReportCard({ pending, onPrepare }: PendingReportCardProps) {
  const t = useTranslations('tools.mockInterview');
  const company = companyLabel(pending.company, pending.companyName);
  const role = pending.role.trim();
  const title = company ? t('pending.title', { company, role }) : t('pending.titleNoCompany', { role });

  return (
    <div
      role="status"
      className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="text-sm text-foreground">{title}</p>
      <Button variant="outline" size="sm" className="min-h-11 shrink-0" onClick={() => onPrepare(pending.sessionId)}>
        {t('pending.prepare')}
      </Button>
    </div>
  );
}

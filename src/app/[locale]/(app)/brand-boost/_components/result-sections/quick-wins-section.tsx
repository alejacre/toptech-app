'use client';

import { ImpactLabel } from '@/components/tools/impact-label';
import type { LinkedInReviewResponse } from '@/lib/types';

type QuickWinsSectionProps = {
  quickWins: LinkedInReviewResponse['quickWins'];
};

export function QuickWinsSection({ quickWins }: QuickWinsSectionProps): React.ReactNode {
  return (
    <>
      <ul className="divide-y divide-border">
        {quickWins.map((win, i) => (
          <li key={i} className="flex items-baseline justify-between gap-4 py-3 first:pt-0 last:pb-0">
            <div className="min-w-0">
              <p className="text-foreground">{win.action}</p>
              <p className="text-sm text-muted-foreground">{win.time}</p>
            </div>
            <ImpactLabel impact={win.impact} />
          </li>
        ))}
      </ul>
    </>
  );
}

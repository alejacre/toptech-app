'use client';

import { NumberedList } from '@/components/shared/numbered-list';

type HardTruthsSectionProps = {
  hardTruths: string[];
};

/** Numbered hard truths; the surrounding result block carries the title. */
export function HardTruthsSection({ hardTruths }: HardTruthsSectionProps): React.ReactNode {
  return <NumberedList items={hardTruths} />;
}

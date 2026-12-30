'use client';

import { FeatureError } from '@/components/shared/feature-error';

export default function CvRoastError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <FeatureError error={error} reset={reset} featureNameKey="cvAnalysis" logPrefix="CV Roast page" feature="cvRoast" />
  );
}

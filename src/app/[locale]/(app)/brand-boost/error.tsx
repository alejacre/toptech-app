'use client';

import { FeatureError } from '@/components/shared/feature-error';

export default function PersonalBrandError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <FeatureError
      error={error}
      reset={reset}
      featureNameKey="linkedinAnalysis"
      logPrefix="Personal Brand page"
      feature="linkedin"
    />
  );
}

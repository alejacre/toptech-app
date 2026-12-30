'use client';

import { FeatureError } from '@/components/shared/feature-error';

export default function ResourcesError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <FeatureError
      error={error}
      reset={reset}
      featureNameKey="resources"
      logPrefix="Resources page"
      feature="resources"
    />
  );
}

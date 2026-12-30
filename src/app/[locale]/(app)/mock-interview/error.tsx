'use client';

import { FeatureError } from '@/components/shared/feature-error';

export default function MockInterviewError({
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
      featureNameKey="mockInterview"
      logPrefix="Mock Interview page"
      feature="mockInterview"
    />
  );
}

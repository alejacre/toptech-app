'use client';

import { FeatureError } from '@/components/shared/feature-error';

export default function ResumeBuilderError({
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
      featureNameKey="resumeBuilder"
      logPrefix="Resume builder page"
      feature="resume"
    />
  );
}

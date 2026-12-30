'use client';

import { FeatureError } from '@/components/shared/feature-error';

export default function CoverLetterError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <FeatureError
      error={error}
      reset={reset}
      featureNameKey="coverLetter"
      logPrefix="Cover Letter page"
      feature="coverLetter"
    />
  );
}

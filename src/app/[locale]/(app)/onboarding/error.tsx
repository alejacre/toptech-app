'use client';

import { FeatureError } from '@/components/shared/feature-error';

export default function OnboardingError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <FeatureError
      error={error}
      reset={reset}
      featureNameKey="onboarding"
      logPrefix="Onboarding page"
      feature="onboarding"
    />
  );
}

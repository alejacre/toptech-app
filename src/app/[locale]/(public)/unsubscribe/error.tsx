'use client';

import { FeatureError } from '@/components/shared/feature-error';

export default function UnsubscribeError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <FeatureError
      error={error}
      reset={reset}
      featureNameKey="unsubscribe"
      logPrefix="Unsubscribe page"
      feature="unsubscribe"
    />
  );
}

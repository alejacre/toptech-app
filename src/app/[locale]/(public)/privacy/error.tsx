'use client';

import { FeatureError } from '@/components/shared/feature-error';

export default function PrivacyError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <FeatureError error={error} reset={reset} featureNameKey="privacy" logPrefix="Privacy page" feature="privacy" />
  );
}

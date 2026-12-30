'use client';

import { FeatureError } from '@/components/shared/feature-error';

export default function EnterpriseError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <FeatureError
      error={error}
      reset={reset}
      featureNameKey="enterprise"
      logPrefix="Enterprise page"
      feature="enterprise"
    />
  );
}

'use client';

import { FeatureError } from '@/components/shared/feature-error';

export default function PricingError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <FeatureError error={error} reset={reset} featureNameKey="pricing" logPrefix="Pricing page" feature="pricing" />
  );
}

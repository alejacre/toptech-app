'use client';

import { FeatureError } from '@/components/shared/feature-error';

export default function CookiesError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <FeatureError error={error} reset={reset} featureNameKey="cookies" logPrefix="Cookies page" feature="cookies" />
  );
}

'use client';

import { FeatureError } from '@/components/shared/feature-error';

export default function NewsletterConfirmError({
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
      featureNameKey="newsletterConfirm"
      logPrefix="Newsletter confirm page"
      feature="newsletterConfirm"
    />
  );
}

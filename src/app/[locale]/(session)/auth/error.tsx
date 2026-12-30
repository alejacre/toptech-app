'use client';

import { FeatureError } from '@/components/shared/feature-error';

export default function AuthError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <FeatureError error={error} reset={reset} featureNameKey="auth" logPrefix="Auth page" feature="auth" />;
}

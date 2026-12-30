'use client';

import { FeatureError } from '@/components/shared/feature-error';

export default function AdminError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <FeatureError error={error} reset={reset} featureNameKey="admin" logPrefix="Admin page" feature="admin" />;
}

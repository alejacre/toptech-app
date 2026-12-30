'use client';

import { FeatureError } from '@/components/shared/feature-error';

export default function ProfileError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <FeatureError error={error} reset={reset} featureNameKey="profile" logPrefix="Profile page" feature="profile" />
  );
}

'use client';

import { FeatureError } from '@/components/shared/feature-error';

export default function RoadmapError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <FeatureError error={error} reset={reset} featureNameKey="roadmap" logPrefix="Roadmap page" feature="dashboard" />
  );
}

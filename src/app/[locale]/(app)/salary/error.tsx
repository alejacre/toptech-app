'use client';

import { FeatureError } from '@/components/shared/feature-error';

export default function SalaryError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <FeatureError
      error={error}
      reset={reset}
      featureNameKey="salaryAnalysis"
      logPrefix="Salary page"
      feature="salary"
    />
  );
}

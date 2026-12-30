'use client';

import { FeatureError } from '@/components/shared/feature-error';

export default function ContactError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <FeatureError error={error} reset={reset} featureNameKey="contact" logPrefix="Contact page" feature="contact" />
  );
}

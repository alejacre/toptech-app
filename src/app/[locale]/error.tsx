'use client';

import { FeatureError } from '@/components/shared/feature-error';
import { ClientSessionProviders } from '@/components/session/client-session-providers';

export default function LocaleError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  // Replaces the route group's layout, and with it that group's Convex providers.
  return (
    <ClientSessionProviders>
      <FeatureError error={error} reset={reset} featureNameKey="genericPage" logPrefix="Locale root" feature="global" />
    </ClientSessionProviders>
  );
}

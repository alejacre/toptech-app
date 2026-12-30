'use client';

import { B2BRouteError } from '@/components/b2b/b2b-states';

export default function OrganizationsError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <B2BRouteError onRetry={reset} />;
}

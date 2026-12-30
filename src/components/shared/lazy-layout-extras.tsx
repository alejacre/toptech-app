'use client';

import dynamic from 'next/dynamic';

const CookieBanner = dynamic(() => import('@/components/cookie-banner'), { ssr: false });
const BadgeNotification = dynamic(
  () => import('@/components/shared/badge-notification').then((m) => ({ default: m.BadgeNotification })),
  { ssr: false },
);
const FunnelTracker = dynamic(
  () => import('@/components/shared/funnel-tracker').then((m) => ({ default: m.FunnelTracker })),
  { ssr: false },
);
const ClarityScript = dynamic(
  () => import('@/components/shared/clarity-script').then((m) => ({ default: m.ClarityScript })),
  { ssr: false },
);
const PostHogProvider = dynamic(
  () => import('@/components/general/posthog-provider').then((m) => ({ default: m.PostHogProvider })),
  { ssr: false },
);
const PostHogIdentity = dynamic(
  () => import('@/components/general/posthog-identity').then((m) => ({ default: m.PostHogIdentity })),
  { ssr: false },
);
const AcquisitionTracker = dynamic(
  () => import('@/components/general/acquisition-tracker').then((m) => ({ default: m.AcquisitionTracker })),
  { ssr: false },
);
const MarketingOptInSync = dynamic(
  () => import('@/components/general/marketing-opt-in-sync').then((m) => ({ default: m.MarketingOptInSync })),
  { ssr: false },
);

export function LazyLayoutExtras() {
  return (
    <>
      <CookieBanner />
      <BadgeNotification />
      <FunnelTracker />
      <ClarityScript />
      <PostHogProvider />
      <PostHogIdentity />
      <AcquisitionTracker />
      <MarketingOptInSync />
    </>
  );
}

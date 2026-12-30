import type { Metadata } from 'next';
import PageLayout from '@/components/general/page-layout';
import { buildPageMetadata } from '@/lib/seo/localized-metadata';
import { LicenseRedeemView } from './license-redeem-view';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; code: string }>;
}): Promise<Metadata> {
  const { locale, code } = await params;
  // A per-talk link: never indexed.
  return buildPageMetadata(locale, 'licenseRedeem', `/l/${code}`, { noIndex: true });
}

/** Where a talk's attendees activate their two-hour licence (convex/timedLicenses.ts). */
export default async function LicenseRedeemPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  return (
    <PageLayout hideNewsletter>
      <LicenseRedeemView code={code} />
    </PageLayout>
  );
}

'use client';

import { Suspense } from 'react';
import { BillingSection } from '../_components/billing-section';
import { ProfileSubpage } from '../_components/profile-subpage';

export default function ProfilePlanPage() {
  return (
    <ProfileSubpage section="plan">
      {/* Reads ?billing=success&session_id= from the Stripe return. */}
      <Suspense>
        <BillingSection />
      </Suspense>
    </ProfileSubpage>
  );
}

'use client';

import { AuthGate } from '@/components/auth/auth-gate';
import { DailyOffersPageContent } from '@/components/job-search/job-search-subpages';

/** All of today's offers, one tap from "Ofertas del día" on the home. */
export default function DailyOffersPage() {
  return (
    <div className="container mx-auto max-w-3xl px-4 py-6 md:py-10">
      <AuthGate>
        <DailyOffersPageContent />
      </AuthGate>
    </div>
  );
}

'use client';

import { AuthGate } from '@/components/auth/auth-gate';
import { WeeklyPlanPageContent } from '@/components/job-search/job-search-subpages';

/** The full weekly plan, one tap from "Plan de la semana" on the home. */
export default function WeeklyPlanPage() {
  return (
    <div className="container mx-auto max-w-3xl px-4 py-6 md:py-10">
      <AuthGate>
        <WeeklyPlanPageContent />
      </AuthGate>
    </div>
  );
}

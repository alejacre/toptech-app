'use client';

import { useEffect } from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../../../../convex/_generated/api';
import { AuthGate } from '@/components/auth/auth-gate';
import { useRouter } from '@/i18n/navigation';
import { JobSearchHome, JobSearchHomeSkeleton } from '@/components/job-search/job-search-home';
import { AutomaticTour } from '@/components/shell/tour/guided-tour';

function HomeContent() {
  const { push } = useRouter();
  const onboardingStatus = useQuery(api.onboarding.getOnboardingStatus);
  const needsOnboarding =
    onboardingStatus != null && !onboardingStatus.hasProfile && !onboardingStatus.skippedOnboarding;

  useEffect(() => {
    if (needsOnboarding) push('/onboarding');
  }, [needsOnboarding, push]);

  // Hold until we know whether this user belongs in onboarding, so the home never flashes first.
  if (onboardingStatus === undefined || needsOnboarding) {
    return <JobSearchHomeSkeleton key="skeleton" />;
  }

  return (
    <>
      <JobSearchHome />
      <AutomaticTour />
    </>
  );
}

/** "Tu búsqueda", the signed-in home (the old Roadmap redirects here). */
export default function JobSearchPage() {
  return (
    <div className="container mx-auto max-w-6xl px-4 py-6 md:py-10">
      <AuthGate>
        <HomeContent />
      </AuthGate>
    </div>
  );
}

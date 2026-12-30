'use client';

import { useEffect } from 'react';
// Redirect targets already carry their locale prefix, so this uses Next's router, not next-intl's.
// eslint-disable-next-line @typescript-eslint/no-restricted-imports
import { useRouter, useSearchParams } from 'next/navigation';
import { useQuery } from 'convex/react';
import { useLocale } from 'next-intl';
import { localizedPath, resolveLocale } from '@/i18n/locales';
import { api } from '../../../convex/_generated/api';
import { AuthForm } from '@/components/auth/auth-form';
import { useCurrentUser } from '@/hooks/use-current-user';
import PageLayout from '@/components/general/page-layout';
import { SectionSpinner } from '@/components/shared/spinner';
import { getPostAuthRedirect, getSafeInternalRedirect } from '@/lib/auth/redirect';

interface AuthPageShellProps {
  mode: 'login' | 'signup';
}

export function AuthPageShell({ mode }: AuthPageShellProps) {
  const { replace } = useRouter();
  const searchParams = useSearchParams();
  const locale = resolveLocale(useLocale());
  const { isLoading, isAuthenticated, user } = useCurrentUser();

  const fromAdmin = searchParams.get('from') === 'admin';
  // Fallback destinations have no locale in them; keep en/fr/it users in
  // their locale (explicit redirects already carry the prefix).
  // Empty when the caller gave no (safe) destination: those users get routed by
  // onboarding state instead of bouncing through /roadmap first. Admin logins
  // without one go back to the admin gate of their locale.
  const explicitRedirect = fromAdmin
    ? getSafeInternalRedirect(searchParams.get('redirect'), localizedPath(locale, '/admin/login'))
    : getSafeInternalRedirect(searchParams.get('redirect'), '');
  const shouldCheckOnboarding = isAuthenticated && !explicitRedirect;
  const onboardingStatus = useQuery(api.onboarding.getOnboardingStatus, shouldCheckOnboarding ? {} : 'skip');

  useEffect(() => {
    if (isLoading) return;
    if (!isAuthenticated) return;
    if (user === null) return;

    if (explicitRedirect) {
      replace(explicitRedirect);
      return;
    }

    // Wait for the query so a brand-new account never flashes the roadmap.
    if (onboardingStatus === undefined) return;
    const needsOnboarding =
      onboardingStatus !== null && !onboardingStatus.hasProfile && !onboardingStatus.skippedOnboarding;
    replace(localizedPath(locale, needsOnboarding ? '/onboarding' : getPostAuthRedirect(null)));
  }, [isLoading, isAuthenticated, user, replace, explicitRedirect, onboardingStatus, locale]);

  if (isLoading || isAuthenticated) {
    return (
      <PageLayout hideFooter>
        <SectionSpinner />
      </PageLayout>
    );
  }

  return (
    <PageLayout hideNewsletter hideFooterMobile>
      <div className="flex items-center justify-center px-4 py-12">
        <AuthForm mode={mode} />
      </div>
    </PageLayout>
  );
}

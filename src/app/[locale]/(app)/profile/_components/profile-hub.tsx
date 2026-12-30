'use client';

import { useEffect } from 'react';
import { m } from 'framer-motion';
import { useTranslations } from 'next-intl';
import { useRouter } from '@/i18n/navigation';
import { useCurrentUser } from '@/hooks/use-current-user';
import { ProfileAvatar } from '@/components/shared/profile-avatar';
import { fadeInUp } from '@/lib/constants/animations';
import { ProfileNav } from './profile-nav';

/** Anchors of the old single-page profile, kept so saved links open the matching subpage. */
const LEGACY_HASHES: Record<string, string> = {
  '#logros': '/profile/progress',
  '#onboarding-profile': '/profile/professional',
};

/** /profile: who you are, then the list of subpages. */
export function ProfileHub() {
  const t = useTranslations('pages.profile');
  const { user } = useCurrentUser();
  const router = useRouter();

  useEffect(() => {
    const target = LEGACY_HASHES[window.location.hash];
    if (target) router.replace(target);
  }, [router]);

  return (
    <>
      <m.header {...fadeInUp} className="mb-6 flex items-center gap-4">
        <ProfileAvatar name={user?.name} email={user?.email} image={user?.image} size="lg" editable />
        <div className="min-w-0">
          <h1 className="font-display text-[clamp(1.75rem,5vw,2.5rem)] font-extrabold tracking-tight text-foreground">
            {t('title')}
          </h1>
          {user?.email && <p className="truncate text-sm text-muted-foreground">{user.email}</p>}
        </div>
      </m.header>
      <ProfileNav />
    </>
  );
}

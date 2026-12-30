'use client';

import { useCurrentUser } from '@/hooks/use-current-user';
import { AccountDataControls } from '../_components/account-data-controls';
import { ProfileSubpage } from '../_components/profile-subpage';

export default function ProfileAccountPage() {
  const { user } = useCurrentUser();
  return (
    <ProfileSubpage section="account">
      {user ? (
        <AccountDataControls email={user.email} />
      ) : (
        <div className="h-64 animate-pulse rounded-lg bg-muted" aria-hidden="true" />
      )}
    </ProfileSubpage>
  );
}

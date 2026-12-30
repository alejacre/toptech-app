'use client';

import { useCurrentUser } from '@/hooks/use-current-user';
import { OrganizationPrivacyControls } from '../_components/organization-privacy-controls';
import { ProfileSubpage } from '../_components/profile-subpage';

const ORGANIZATION_PROGRESS_GRANTS_ENABLED = process.env.NEXT_PUBLIC_ORGANIZATION_PROGRESS_ENABLED === 'true';

export default function ProfilePrivacyPage() {
  const { user } = useCurrentUser();
  return (
    <ProfileSubpage section="privacy">
      <OrganizationPrivacyControls enabled={!!user} grantsEnabled={ORGANIZATION_PROGRESS_GRANTS_ENABLED} />
    </ProfileSubpage>
  );
}

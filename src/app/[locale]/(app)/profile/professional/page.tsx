'use client';

import { ProfessionalProfileCard } from '../_components/professional-profile-card';
import { ProfileSubpage } from '../_components/profile-subpage';

export default function ProfileProfessionalPage() {
  return (
    <ProfileSubpage section="professional">
      <ProfessionalProfileCard />
    </ProfileSubpage>
  );
}

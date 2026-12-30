'use client';

import { PersonalInfoForm } from '../_components/personal-info-form';
import { ProfileSubpage } from '../_components/profile-subpage';

export default function ProfilePersonalPage() {
  return (
    <ProfileSubpage section="personal">
      <PersonalInfoForm />
    </ProfileSubpage>
  );
}

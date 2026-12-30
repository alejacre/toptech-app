'use client';

import { m } from 'framer-motion';
import { useTranslations } from 'next-intl';
import { useQuery } from 'convex/react';
import { RefreshCw } from 'lucide-react';
import { api } from '../../../../../../convex/_generated/api';
import { useCurrentUser } from '@/hooks/use-current-user';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import { fadeInUp } from '@/lib/constants/animations';
import { ProfileCardHeader } from './profile-card-header';

type OnboardingProfile = NonNullable<typeof api.onboarding.getMyProfile._returnType>;

function ProfileFacts({
  structuredProfile,
}: {
  structuredProfile: NonNullable<OnboardingProfile['structuredProfile']>;
}) {
  const t = useTranslations('onboarding.profile.fields');
  const { sector, seniorityLevel, keySkills, targetRole } = structuredProfile;
  const facts = [
    { label: t('targetRole'), value: targetRole },
    { label: t('seniorityLevel'), value: seniorityLevel },
    { label: t('sector'), value: sector },
    { label: t('keySkills'), value: keySkills?.join(', ') },
  ].filter((fact) => fact.value);
  return (
    <dl className="space-y-2 text-sm">
      {facts.map(({ label, value }) => (
        <div key={label} className="grid grid-cols-[8rem_1fr] gap-3">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="text-foreground">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** "Tu perfil profesional": the onboarding summary and facts, or the nudge to create it. */
export function ProfessionalProfileCard() {
  const tOnb = useTranslations('onboarding');
  const { user } = useCurrentUser();
  const profile = useQuery(api.onboarding.getMyProfile, user ? {} : 'skip');

  return (
    <m.div {...fadeInUp} id="onboarding-profile" className="bg-card border border-border rounded-lg p-5 md:p-8">
      <ProfileCardHeader
        title={tOnb('profile.title')}
        subtitle={profile ? tOnb('profile.subtitle') : undefined}
        className="mb-5"
      />

      {profile === undefined ? (
        <div className="h-24 animate-pulse rounded-lg bg-muted" aria-hidden="true" />
      ) : profile ? (
        <div className="space-y-4">
          <p className="text-sm text-foreground leading-relaxed">{profile.summary}</p>
          {profile.structuredProfile && <ProfileFacts structuredProfile={profile.structuredProfile} />}
          <Button variant="outline" className="gap-2" asChild>
            <Link href="/onboarding">
              <RefreshCw className="size-4" />
              {tOnb('profile.redo')}
            </Link>
          </Button>
        </div>
      ) : (
        <div>
          <p className="text-sm text-muted-foreground mb-4">{tOnb('nudge.subtitle')}</p>
          <Button asChild>
            <Link href="/onboarding">{tOnb('nudge.title')}</Link>
          </Button>
        </div>
      )}
    </m.div>
  );
}

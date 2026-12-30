'use client';

import { useQuery } from 'convex/react';
import { useTranslations } from 'next-intl';
import { api } from '../../../../../../convex/_generated/api';
import { BadgeGallery } from '@/components/job-search/badge-gallery';
import { SearchNumbers } from '@/components/job-search/home-applications-card';
import { InfoTip } from '@/components/ui/info-tip';
import { ProfileSubpage } from '../_components/profile-subpage';

export default function ProfileProgressPage() {
  const tNumbers = useTranslations('jobSearch.numbers');
  const home = useQuery(api.jobSearch.getHome);

  return (
    <ProfileSubpage section="progress">
      {home !== null && (
        <section aria-labelledby="search-numbers-title" className="rounded-lg border border-border bg-card p-5">
          <div className="mb-2 flex items-center gap-2">
            <h2 id="search-numbers-title" className="font-display text-lg font-bold text-foreground">
              {tNumbers('title')}
            </h2>
            <InfoTip text={tNumbers('hint')} />
          </div>
          {home === undefined ? (
            <div className="h-40 animate-pulse rounded-lg bg-muted" aria-hidden="true" />
          ) : (
            <SearchNumbers numbers={home.numbers} />
          )}
        </section>
      )}
      <div className="rounded-lg border border-border bg-card p-5">
        <BadgeGallery surface="profile" />
      </div>
    </ProfileSubpage>
  );
}

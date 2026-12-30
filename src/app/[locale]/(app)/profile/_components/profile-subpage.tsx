'use client';

import { useTranslations } from 'next-intl';
import { ChevronLeft } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import type { ProfileSection } from './profile-nav';

/**
 * One profile subpage: "Volver" to the list (phones only; from lg the list is
 * beside it), the page title for assistive tech, then its cards.
 */
export function ProfileSubpage({ section, children }: { section: ProfileSection; children: React.ReactNode }) {
  const t = useTranslations('pages.profile.nav');
  return (
    <div>
      <Link
        href="/profile"
        className="-ml-2 mb-3 inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-sm font-bold text-accent-link lg:hidden"
      >
        <ChevronLeft className="size-4" aria-hidden="true" />
        {t('back')}
      </Link>
      <h1 className="sr-only">{t(section)}</h1>
      <div className="space-y-6">{children}</div>
    </div>
  );
}

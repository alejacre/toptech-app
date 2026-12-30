'use client';

import { useState } from 'react';
import { useConvexAuth, useMutation, useQuery } from 'convex/react';
import { useLocale, useTranslations } from 'next-intl';
import { CheckCircle2, Clock, XCircle, type LucideIcon } from 'lucide-react';
import { api } from '../../../../../../convex/_generated/api';
import { Button } from '@/components/ui/button';
import { ErrorAlert } from '@/components/shared/error-alert';
import { SectionSpinner } from '@/components/shared/spinner';
import { getPathname, Link } from '@/i18n/navigation';
import { getAuthNavigationHref } from '@/lib/auth/redirect';
import { formatLicenseDate, formatLicenseTime } from '@/lib/timed-licenses/format';

/**
 * Activates a timed licence for the signed-in visitor. A guest sees what the
 * licence is and signs up or in, coming back here to activate. The server
 * decides seats and the window; this view only shows its answer.
 */
export function LicenseRedeemView({ code }: { code: string }) {
  const t = useTranslations('pages.licenseRedeem');
  const locale = useLocale();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const info = useQuery(api.timedLicenses.getByCodeForMe, isLoading ? 'skip' : { code });
  const redeem = useMutation(api.timedLicenses.redeem);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (isLoading || info === undefined) return <SectionSpinner />;

  if (info.state === 'invalid') {
    return (
      <Shell icon={XCircle} title={t('invalidTitle')}>
        <p className="text-muted-foreground">{t('invalidBody')}</p>
      </Shell>
    );
  }

  if (info.state === 'revoked' || info.state === 'ended' || info.state === 'full') {
    return (
      <Shell icon={XCircle} title={t(`${info.state}Title`)}>
        <p className="text-muted-foreground">{t(`${info.state}Body`)}</p>
      </Shell>
    );
  }

  const windowLabel = t('window', {
    date: formatLicenseDate(info.startsAt, locale),
    start: formatLicenseTime(info.startsAt, locale),
    end: formatLicenseTime(info.endsAt, locale),
  });

  if (info.alreadyRedeemed) {
    // The server's state at query time: active or upcoming (ended and revoked are handled above).
    const live = info.state === 'active';
    return (
      <Shell icon={live ? CheckCircle2 : Clock} title={t(live ? 'activeTitle' : 'upcomingTitle')}>
        <p className="font-bold text-foreground">{info.name}</p>
        <p className="text-muted-foreground">
          {live
            ? t('activeBody', { time: formatLicenseTime(info.endsAt, locale) })
            : t('upcomingBody', {
                date: formatLicenseDate(info.startsAt, locale),
                time: formatLicenseTime(info.startsAt, locale),
              })}
        </p>
        <Button asChild size="lg" className="mt-6">
          <Link href="/tools">{t('goToTools')}</Link>
        </Button>
      </Shell>
    );
  }

  async function activate() {
    setSubmitting(true);
    setError(null);
    try {
      await redeem({ code });
    } catch (cause) {
      console.error(cause);
      setError(t('error'));
    } finally {
      setSubmitting(false);
    }
  }

  const returnTo = getPathname({ href: `/l/${code}`, locale });

  return (
    <Shell title={info.name}>
      <p className="font-bold tabular-nums text-foreground">{windowLabel}</p>
      <p className="mt-2 text-muted-foreground">{t('perks')}</p>
      {isAuthenticated ? (
        <Button size="lg" className="mt-6" disabled={submitting} onClick={() => void activate()}>
          {submitting ? t('activating') : t('activate')}
        </Button>
      ) : (
        <div className="mt-6 flex flex-col gap-3 sm:flex-row">
          <Button asChild size="lg">
            <Link href={getAuthNavigationHref('/auth/signup', { redirect: returnTo })}>{t('signup')}</Link>
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link href={getAuthNavigationHref('/auth/login', { redirect: returnTo })}>{t('login')}</Link>
          </Button>
        </div>
      )}
      {error && <ErrorAlert message={error} className="mt-4 py-2.5" />}
    </Shell>
  );
}

function Shell({
  icon: Icon,
  title,
  children,
}: {
  /** Only for a state (active, upcoming, not valid). */
  icon?: LucideIcon;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mx-auto max-w-xl px-4 py-16">
      <div className="rounded-lg border border-border bg-card p-6 sm:p-8">
        {Icon && <Icon className="mb-4 size-8 text-muted-foreground" aria-hidden="true" />}
        <h1 className="font-display text-2xl font-bold text-foreground">{title}</h1>
        <div className="mt-3">{children}</div>
      </div>
    </section>
  );
}

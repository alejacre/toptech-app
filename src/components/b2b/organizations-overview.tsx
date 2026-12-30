'use client';

import { useMutation } from 'convex/react';
import { ArrowRight, Check } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { InfoTip } from '@/components/ui/info-tip';
import { getIntlLocale } from '@/lib/utils/locale';
import { isInvitationExpired, type B2BInvitationRow, type B2BOrganizationRow } from '@/lib/b2b/access';
import { invitationExpiresAt } from '../../../convex/lib/organizationInvitations';
import { organizationStatus } from '../../../convex/lib/organizationRules';
import { useB2BWorkspace } from './b2b-provider';
import { OperationFeedback } from './b2b-ui';
import { B2BStatusBadge } from './status-badge';
import { useB2BOperation } from './use-b2b-operation';

export function OrganizationsOverview() {
  const { organizations, invitations } = useB2BWorkspace();
  const acceptInvitation = useMutation(api.organizationMemberships.acceptInvitation);

  return (
    <OrganizationsOverviewView
      organizations={organizations}
      invitations={invitations}
      onAcceptInvitation={(membershipId) => acceptInvitation({ membershipId })}
    />
  );
}

export function OrganizationsOverviewView({
  organizations,
  invitations,
  onAcceptInvitation,
}: {
  organizations: B2BOrganizationRow[];
  invitations: B2BInvitationRow[];
  onAcceptInvitation: (membershipId: Id<'organizationMemberships'>) => Promise<unknown>;
}) {
  const t = useTranslations('b2b.overview');
  const tCommon = useTranslations('b2b.common');
  const tRoles = useTranslations('b2b.roles');
  const tStatuses = useTranslations('b2b.statuses');
  const locale = useLocale();
  const { feedback, pendingKey, runOperation } = useB2BOperation();

  return (
    <div className="space-y-8">
      <header>
        <div className="flex items-center gap-2">
          <h1 className="font-display text-2xl font-extrabold text-foreground sm:text-3xl">{t('title')}</h1>
          <InfoTip text={t('privacy')} />
        </div>
      </header>

      {feedback && <OperationFeedback feedback={feedback} />}

      {invitations.length > 0 && (
        <section aria-labelledby="pending-invitations-title">
          <h2 id="pending-invitations-title" className="mb-3 font-display text-lg font-bold text-foreground">
            {t('invitationsTitle')}
          </h2>

          <div className="overflow-hidden rounded-lg border border-border bg-card">
            <ul className="divide-y divide-border">
              {invitations.map(({ membership, organization }) => {
                const expired = isInvitationExpired(membership);
                const archived = organizationStatus(organization) === 'archived';
                return (
                  <li
                    key={membership._id}
                    className="flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-normal text-foreground">{organization.name}</p>
                        {expired && <B2BStatusBadge label={tStatuses('expired')} tone="danger" />}
                        {archived && <B2BStatusBadge label={tStatuses('organization.archived')} tone="danger" />}
                      </div>
                      <p className="mt-1 flex flex-wrap gap-x-4 text-xs text-muted-foreground">
                        <span>{tRoles(membership.role)}</span>
                        <span>
                          {t('expires', {
                            date: new Date(invitationExpiresAt(membership)).toLocaleDateString(getIntlLocale(locale)),
                          })}
                        </span>
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={t('acceptFor', { organization: organization.name })}
                      disabled={expired || archived || pendingKey !== null}
                      onClick={() =>
                        void runOperation(`invitation:${membership._id}`, () => onAcceptInvitation(membership._id), {
                          success: t('accepted'),
                          error: t('acceptError'),
                        })
                      }
                    >
                      <Check className="size-4" />
                      {pendingKey === `invitation:${membership._id}` ? tCommon('working') : t('accept')}
                    </Button>
                  </li>
                );
              })}
            </ul>
          </div>
        </section>
      )}

      <section aria-labelledby="organizations-title">
        {/* Alone on the page, the list is already named by its title. */}
        <h2
          id="organizations-title"
          className={invitations.length > 0 ? 'mb-3 font-display text-lg font-bold text-foreground' : 'sr-only'}
        >
          {t('organizationsTitle')}
        </h2>

        {organizations.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('emptyDescription')}</p>
        ) : (
          <div className="overflow-hidden rounded-lg border border-border bg-card">
            <ul className="divide-y divide-border">
              {organizations.map(({ membership, organization }) => {
                const status = organizationStatus(organization);
                return (
                  <li key={organization._id}>
                    <Link
                      href={`/organizations/${organization._id}`}
                      className="flex min-h-16 items-center gap-4 px-4 py-3 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate font-normal text-foreground">{organization.name}</p>
                          {status !== 'active' && <B2BStatusBadge label={tStatuses(`organization.${status}`)} />}
                        </div>
                        <p className="mt-1 truncate text-xs text-muted-foreground">{tRoles(membership.role)}</p>
                      </div>
                      <ArrowRight className="size-4 shrink-0 text-muted-foreground" />
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
}

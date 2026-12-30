'use client';

import { Check } from 'lucide-react';
import { useMutation, useQuery } from 'convex/react';
import { useLocale, useTranslations } from 'next-intl';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { getIntlLocale } from '@/lib/utils/locale';
import { getStudentInvitationRows, isInvitationExpired, type StudentInvitationRow } from '@/lib/b2b/access';
import { invitationExpiresAt } from '../../../convex/lib/organizationInvitations';
import { organizationStatus } from '../../../convex/lib/organizationRules';
import { B2BStatusBadge } from './status-badge';
import { OperationFeedback } from './b2b-ui';
import { useB2BOperation, type B2BOperationFeedback } from './use-b2b-operation';

export function StudentOrganizationInvitations() {
  const rawInvitations = useQuery(api.organizationMemberships.listPendingInvitations);
  const acceptInvitation = useMutation(api.organizationMemberships.acceptInvitation);
  const invitations = getStudentInvitationRows(rawInvitations);
  const t = useTranslations('b2b.studentInvitations');
  const { feedback, pendingKey, runOperation } = useB2BOperation();

  if (rawInvitations === undefined || (invitations.length === 0 && feedback === null)) return null;

  return (
    <StudentOrganizationInvitationsView
      invitations={invitations}
      feedback={feedback}
      pendingKey={pendingKey}
      onAcceptInvitation={(membershipId) =>
        runOperation(`student-invitation:${membershipId}`, () => acceptInvitation({ membershipId }), {
          success: t('accepted'),
          error: t('acceptError'),
        })
      }
    />
  );
}

export function StudentOrganizationInvitationsView({
  invitations,
  feedback,
  pendingKey,
  onAcceptInvitation,
}: {
  invitations: StudentInvitationRow[];
  feedback: B2BOperationFeedback | null;
  pendingKey: string | null;
  onAcceptInvitation: (membershipId: Id<'organizationMemberships'>) => Promise<boolean>;
}) {
  const t = useTranslations('b2b.studentInvitations');
  const tCommon = useTranslations('b2b.common');
  const tStatuses = useTranslations('b2b.statuses');
  const locale = useLocale();

  return (
    <section aria-labelledby="student-organization-invitations-title" className="border-y border-border py-5">
      <h2 id="student-organization-invitations-title" className="mb-4 font-display font-bold text-foreground">
        {t('title')}
      </h2>

      {feedback && <OperationFeedback feedback={feedback} />}

      {invitations.length > 0 && (
        <div
          role="note"
          aria-labelledby="student-organization-invitations-data-notice"
          className="mt-4 space-y-2 text-sm"
        >
          <p id="student-organization-invitations-data-notice" className="font-bold text-foreground">
            {t('dataNotice.title')}
          </p>
          <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
            <li>{t('dataNotice.activates')}</li>
            <li>{t('dataNotice.orgAdmin')}</li>
            <li>{t('dataNotice.coordinator')}</li>
          </ul>
          <p className="text-muted-foreground">{t('dataNotice.neverShared')}</p>
          <Link
            href="/profile/privacy"
            className="inline-block font-normal text-accent-link underline underline-offset-2"
          >
            {t('dataNotice.manageConsent')}
          </Link>
        </div>
      )}

      {invitations.length > 0 && (
        <ul className="mt-4 divide-y divide-border border-y border-border">
          {invitations.map(({ membership, organization }) => {
            const archived = organizationStatus(organization) === 'archived';
            const expired = isInvitationExpired(membership);
            return (
              <li
                key={membership._id}
                className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-normal text-foreground">{organization.name}</p>
                    {expired && <B2BStatusBadge label={tStatuses('expired')} tone="danger" />}
                    {archived && <B2BStatusBadge label={tStatuses('organization.archived')} tone="danger" />}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t('expires', {
                      date: new Date(invitationExpiresAt(membership)).toLocaleDateString(getIntlLocale(locale)),
                    })}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={t('acceptFor', { organization: organization.name })}
                  disabled={expired || archived || pendingKey !== null}
                  onClick={() => void onAcceptInvitation(membership._id)}
                >
                  <Check className="size-4" />
                  {pendingKey === `student-invitation:${membership._id}` ? tCommon('working') : t('accept')}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

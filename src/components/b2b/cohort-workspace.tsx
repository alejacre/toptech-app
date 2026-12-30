'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { ArrowLeft, Edit3, GraduationCap, UserPlus, Users } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { api } from '../../../convex/_generated/api';
import type { Doc, Id } from '../../../convex/_generated/dataModel';
import { Link } from '@/i18n/navigation';
import { useAdjustOnChange } from '@/hooks/use-adjust-on-change';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { getIntlLocale } from '@/lib/utils/locale';
import { dateInputToTimestamp, formatDateRange, timestampToDateInput } from '@/lib/b2b/dates';
import type { FilterAccessors, SortAccessors, SortState } from '@/lib/b2b/table-controls';
import {
  canManageOrganization,
  getEnrollmentActions,
  getEnrollmentInvitationMode,
  isInvitationExpired,
  type B2BOrganizationRow,
  type CohortStatus,
  type EnrollmentStatus,
  type OrganizationMembershipSummary,
} from '@/lib/b2b/access';
import { invitationExpiresAt } from '../../../convex/lib/organizationInvitations';
import { organizationStatus } from '../../../convex/lib/organizationRules';
import { normalizeEmail } from '../../../convex/lib/utils';
import { useB2BWorkspace } from './b2b-provider';
import { B2BRouteLoading } from './b2b-states';
import { CohortProgressReport } from './cohort-progress-report';
import {
  B2BActionMenu,
  B2BEmptyState,
  B2BField,
  B2B_FORM_INPUT_CLASS,
  B2BNoMatches,
  B2BSortableHead,
  B2BTableLoading,
  B2BTableToolbar,
  B2BWarningNotice,
  OperationFeedback,
  type B2BAction,
} from './b2b-ui';
import { B2BStatusBadge, getStatusTone } from './status-badge';
import { useB2BOperation, type B2BOperationFeedback } from './use-b2b-operation';
import { useTableControls } from './use-table-controls';
import { cn } from '@/lib/utils';

type MutationResult = Promise<boolean>;

type EnrollmentSortKey = 'email' | 'status' | 'enrolledAt';

/** Status as rendered in the badge: an expired invitation is filtered as `expired`, not `invited`. */
function getEnrollmentDisplayStatus(enrollment: Doc<'cohortEnrollments'>): EnrollmentStatus | 'expired' {
  return isInvitationExpired(enrollment) ? 'expired' : enrollment.status;
}

const ENROLLMENT_STATUS_FILTERS: EnrollmentStatus[] = ['invited', 'active', 'completed', 'withdrawn', 'removed'];
const ENROLLMENT_FILTER_ACCESSORS: FilterAccessors<Doc<'cohortEnrollments'>> = {
  getEmail: (enrollment) => enrollment.email,
  getStatus: getEnrollmentDisplayStatus,
};
const ENROLLMENT_SORT_ACCESSORS: SortAccessors<Doc<'cohortEnrollments'>, EnrollmentSortKey> = {
  email: (enrollment) => enrollment.email,
  status: getEnrollmentDisplayStatus,
  enrolledAt: (enrollment) => enrollment.enrolledAt,
};
const ENROLLMENT_DEFAULT_SORT: SortState<EnrollmentSortKey> = { key: 'enrolledAt', direction: 'desc' };

interface CohortWorkspaceViewProps {
  access: B2BOrganizationRow;
  cohort: Doc<'cohorts'>;
  enrollments: Doc<'cohortEnrollments'>[] | undefined;
  memberships: OrganizationMembershipSummary[] | undefined;
  pendingKey: string | null;
  feedback: B2BOperationFeedback | null;
  onUpdateCohort: (input: { name: string; status: CohortStatus; startsAt?: number; endsAt?: number }) => MutationResult;
  onInviteStudent: (email: string) => MutationResult;
  onUpdateEnrollmentStatus: (enrollmentId: Id<'cohortEnrollments'>, status: EnrollmentStatus) => MutationResult;
  onReinviteEnrollment: (enrollment: Doc<'cohortEnrollments'>) => MutationResult;
}

export function CohortWorkspace({
  organizationId,
  cohortId,
}: {
  organizationId: Id<'organizations'>;
  cohortId: Id<'cohorts'>;
}) {
  const t = useTranslations('b2b.cohort');
  const { organizations } = useB2BWorkspace();
  const access = organizations.find((row) => row.organization._id === organizationId);
  const cohort = useQuery(api.cohorts.getById, access ? { cohortId } : 'skip');
  const validCohort = cohort?.organizationId === organizationId ? cohort : null;
  const enrollments = useQuery(api.cohortEnrollments.listForCohort, validCohort ? { cohortId } : 'skip');
  const memberships = useQuery(
    api.organizationMemberships.listForOrganization,
    validCohort ? { organizationId } : 'skip',
  );

  const updateCohort = useMutation(api.cohorts.update);
  const inviteStudent = useMutation(api.cohortEnrollments.inviteStudent);
  const updateEnrollmentStatus = useMutation(api.cohortEnrollments.updateStatus);

  const { feedback, pendingKey, runOperation } = useB2BOperation();

  if (!access) return <CohortAccessDenied />;
  if (cohort === undefined) return <B2BRouteLoading />;
  if (!validCohort) return <CohortAccessDenied />;

  return (
    <CohortWorkspaceView
      access={access}
      cohort={validCohort}
      enrollments={enrollments}
      memberships={memberships}
      pendingKey={pendingKey}
      feedback={feedback}
      onUpdateCohort={(input) =>
        runOperation('cohort:update', () => updateCohort({ cohortId, ...input }), {
          success: t('updated'),
          error: t('updateError'),
        })
      }
      onInviteStudent={(email) =>
        runOperation('enrollment:invite', () => inviteStudent({ cohortId, email }), {
          success: t('students.statusUpdated'),
          error: t('students.invitationError'),
        })
      }
      onUpdateEnrollmentStatus={(enrollmentId, status) =>
        runOperation(`enrollment:${enrollmentId}:status`, () => updateEnrollmentStatus({ enrollmentId, status }), {
          success: t('students.statusUpdated'),
          error: t('students.statusUpdateError'),
        })
      }
      onReinviteEnrollment={(enrollment) =>
        runOperation(
          `enrollment:${enrollment._id}:reinvite`,
          () => inviteStudent({ cohortId, email: enrollment.email }),
          {
            success: t('students.statusUpdated'),
            error: t('students.invitationError'),
          },
        )
      }
    />
  );
}

export function CohortWorkspaceView({
  access,
  cohort,
  enrollments,
  memberships,
  pendingKey,
  feedback,
  onUpdateCohort,
  onInviteStudent,
  onUpdateEnrollmentStatus,
  onReinviteEnrollment,
}: CohortWorkspaceViewProps) {
  const t = useTranslations('b2b.cohort');
  const tCommon = useTranslations('b2b.common');
  const tRoles = useTranslations('b2b.roles');
  const tStatuses = useTranslations('b2b.statuses');
  const locale = useLocale();
  const { organization, membership } = access;
  const canManage = canManageOrganization(membership.role);
  const organizationArchived = organizationStatus(organization) === 'archived';
  const draftNotice = cohort.status === 'draft' && !organizationArchived;
  const [editing, setEditing] = useState(false);

  return (
    <div className="space-y-10">
      <header>
        <Link
          href={`/organizations/${organization._id}`}
          className="mb-4 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          {organization.name}
        </Link>

        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="font-display text-2xl font-extrabold text-foreground sm:text-3xl">{cohort.name}</h1>
              {/* The notice below already says that a draft is one. */}
              {cohort.status !== 'active' && !draftNotice && (
                <B2BStatusBadge label={tStatuses(`cohort.${cohort.status}`)} tone={getStatusTone(cohort.status)} />
              )}
            </div>
            <p className="mt-2 flex flex-wrap gap-x-4 text-sm text-muted-foreground">
              {(cohort.startsAt || cohort.endsAt) && (
                <span>{formatDateRange(cohort.startsAt, cohort.endsAt, locale, tCommon('notSet'))}</span>
              )}
              <span>{tRoles(membership.role)}</span>
              {!canManage && <span>{tCommon('readOnly')}</span>}
            </p>
          </div>

          {canManage && (
            <Button variant="outline" size="sm" onClick={() => setEditing((value) => !value)}>
              <Edit3 className="size-4" />
              {editing ? tCommon('cancel') : t('edit')}
            </Button>
          )}
        </div>
      </header>

      {feedback && <OperationFeedback feedback={feedback} />}

      {organizationArchived && (
        <B2BWarningNotice className="text-sm text-warning">{t('organizationArchivedNotice')}</B2BWarningNotice>
      )}

      {draftNotice && (
        <B2BWarningNotice role="note" className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-warning">{t('draftNotice')}</p>
          {canManage && (
            <Button
              variant="outline"
              size="sm"
              className="shrink-0"
              disabled={pendingKey !== null}
              onClick={() =>
                void onUpdateCohort({
                  name: cohort.name,
                  status: 'active',
                  startsAt: cohort.startsAt,
                  endsAt: cohort.endsAt,
                })
              }
            >
              {pendingKey === 'cohort:update' ? tCommon('working') : t('activate')}
            </Button>
          )}
        </B2BWarningNotice>
      )}

      {editing && canManage && (
        <CohortSettingsForm
          cohort={cohort}
          pending={pendingKey !== null}
          onSubmit={async (input) => {
            const updated = await onUpdateCohort(input);
            if (updated) setEditing(false);
            return updated;
          }}
        />
      )}

      <EnrollmentsSection
        access={access}
        cohort={cohort}
        enrollments={enrollments}
        memberships={memberships}
        canManage={canManage}
        pendingKey={pendingKey}
        inviteIsPrimary={!editing}
        onInvite={onInviteStudent}
        onStatusChange={onUpdateEnrollmentStatus}
        onReinvite={onReinviteEnrollment}
      />

      <CohortProgressReport cohortId={cohort._id} />
    </div>
  );
}

function CohortSettingsForm({
  cohort,
  pending,
  onSubmit,
}: {
  cohort: Doc<'cohorts'>;
  pending: boolean;
  onSubmit: (input: { name: string; status: CohortStatus; startsAt?: number; endsAt?: number }) => MutationResult;
}) {
  const t = useTranslations('b2b.cohort');
  const tCommon = useTranslations('b2b.common');
  const tStatuses = useTranslations('b2b.statuses');
  const [name, setName] = useState(cohort.name);
  const [status, setStatus] = useState<CohortStatus>(cohort.status);
  const [startsAt, setStartsAt] = useState(timestampToDateInput(cohort.startsAt));
  const [endsAt, setEndsAt] = useState(timestampToDateInput(cohort.endsAt));
  const [error, setError] = useState<string | null>(null);

  useAdjustOnChange(() => {
    setName(cohort.name);
    setStatus(cohort.status);
    setStartsAt(timestampToDateInput(cohort.startsAt));
    setEndsAt(timestampToDateInput(cohort.endsAt));
  }, [cohort.endsAt, cohort.name, cohort.startsAt, cohort.status]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if ((cohort.startsAt && !startsAt) || (cohort.endsAt && !endsAt)) {
      setError(t('datesCannotBeCleared'));
      return;
    }
    const start = startsAt ? dateInputToTimestamp(startsAt) : undefined;
    const end = endsAt ? dateInputToTimestamp(endsAt) : undefined;
    if (start !== undefined && end !== undefined && end < start) {
      setError(t('invalidDates'));
      return;
    }
    setError(null);
    await onSubmit({ name, status, startsAt: start, endsAt: end });
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="rounded-lg border border-border bg-card p-4">
      <h2 className="mb-4 font-display font-bold text-foreground">{t('settingsTitle')}</h2>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_170px_170px_180px_auto] xl:items-end">
        <B2BField label={t('name')} htmlFor="cohort-edit-name">
          <Input
            id="cohort-edit-name"
            className={B2B_FORM_INPUT_CLASS}
            value={name}
            onChange={(event) => setName(event.target.value)}
            minLength={2}
            maxLength={120}
            required
          />
        </B2BField>
        <B2BField label={t('startsAt')} htmlFor="cohort-edit-start">
          <Input
            id="cohort-edit-start"
            className={B2B_FORM_INPUT_CLASS}
            type="date"
            value={startsAt}
            onChange={(event) => setStartsAt(event.target.value)}
            required={cohort.startsAt !== undefined}
          />
        </B2BField>
        <B2BField label={t('endsAt')} htmlFor="cohort-edit-end">
          <Input
            id="cohort-edit-end"
            className={B2B_FORM_INPUT_CLASS}
            type="date"
            value={endsAt}
            onChange={(event) => setEndsAt(event.target.value)}
            required={cohort.endsAt !== undefined}
          />
        </B2BField>
        <B2BField label={tCommon('status')} htmlFor="cohort-edit-status">
          <NativeSelect
            id="cohort-edit-status"
            value={status}
            onChange={(event) => setStatus(event.target.value as CohortStatus)}
            className={B2B_FORM_INPUT_CLASS}
          >
            <option value="draft">{tStatuses('cohort.draft')}</option>
            <option value="active">{tStatuses('cohort.active')}</option>
            <option value="completed">{tStatuses('cohort.completed')}</option>
            <option value="archived">{tStatuses('cohort.archived')}</option>
          </NativeSelect>
        </B2BField>
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? tCommon('working') : tCommon('save')}
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {error}
        </p>
      )}
    </form>
  );
}

function EnrollmentsSection({
  access,
  cohort,
  enrollments,
  memberships,
  canManage,
  pendingKey,
  inviteIsPrimary,
  onInvite,
  onStatusChange,
  onReinvite,
}: {
  access: B2BOrganizationRow;
  cohort: Doc<'cohorts'>;
  enrollments: Doc<'cohortEnrollments'>[] | undefined;
  memberships: OrganizationMembershipSummary[] | undefined;
  canManage: boolean;
  pendingKey: string | null;
  /** False while the settings form is open, so its Save stays the one filled action. */
  inviteIsPrimary: boolean;
  onInvite: (email: string) => MutationResult;
  onStatusChange: (enrollmentId: Id<'cohortEnrollments'>, status: EnrollmentStatus) => MutationResult;
  onReinvite: (enrollment: Doc<'cohortEnrollments'>) => MutationResult;
}) {
  const t = useTranslations('b2b.cohort.students');
  const tCommon = useTranslations('b2b.common');
  const tStatuses = useTranslations('b2b.statuses');
  const tActions = useTranslations('b2b.actions');
  const locale = useLocale();
  const organizationArchived = organizationStatus(access.organization) === 'archived';
  const cohortArchived = cohort.status === 'archived';
  const [email, setEmail] = useState('');
  const [confirmEnrollmentEmail, setConfirmEnrollmentEmail] = useState<string | null>(null);
  const membershipByEmail = useMemo(
    () => new Map((memberships ?? []).map((membership) => [normalizeEmail(membership.email), membership] as const)),
    [memberships],
  );
  const membershipDataLoading = memberships === undefined;
  const table = useTableControls({
    rows: enrollments,
    statuses: [...ENROLLMENT_STATUS_FILTERS, 'expired'],
    filterAccessors: ENROLLMENT_FILTER_ACCESSORS,
    sortAccessors: ENROLLMENT_SORT_ACCESSORS,
    defaultSort: ENROLLMENT_DEFAULT_SORT,
  });
  const inviteMembership = email ? membershipByEmail.get(normalizeEmail(email)) : undefined;
  const invitationMode = getEnrollmentInvitationMode(inviteMembership);
  const enrollsImmediately = invitationMode === 'immediate';
  const membershipIsEligible = invitationMode !== 'ineligible';
  // Only what changes the next step; how an ordinary invitation works is the field's hint.
  const invitationNote = membershipDataLoading
    ? t('membershipLoading')
    : !membershipIsEligible
      ? t('ineligibleMembership')
      : enrollsImmediately
        ? t('immediateEnrollmentNote')
        : null;
  const invitationsDisabled = organizationArchived || cohortArchived;

  async function handleInvite(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (membershipDataLoading) return;
    const normalizedEmail = email.trim();
    if (enrollsImmediately) {
      setConfirmEnrollmentEmail(normalizedEmail);
      return;
    }
    await submitInvite(normalizedEmail);
  }

  async function submitInvite(invitationEmail: string): Promise<void> {
    const invited = await onInvite(invitationEmail);
    if (invited) setEmail('');
  }

  return (
    <section aria-labelledby="students-heading">
      <h2 id="students-heading" className="font-display text-lg font-bold text-foreground">
        {t('title')}
      </h2>

      {canManage && (
        <form
          onSubmit={(event) => void handleInvite(event)}
          className="mt-5 grid gap-3 rounded-lg border border-border bg-card p-4 md:grid-cols-[minmax(0,1fr)_auto] md:items-end"
        >
          <B2BField label={t('inviteEmail')} htmlFor="student-email" hint={t('deliveryNote')}>
            <Input
              id="student-email"
              className={B2B_FORM_INPUT_CLASS}
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder={t('emailPlaceholder')}
              aria-describedby={invitationNote ? 'student-invitation-note' : undefined}
              aria-invalid={!membershipDataLoading && !membershipIsEligible}
              required
              disabled={invitationsDisabled}
            />
          </B2BField>
          <Button
            type="submit"
            variant={inviteIsPrimary ? 'default' : 'outline'}
            size="lg"
            disabled={invitationsDisabled || membershipDataLoading || !membershipIsEligible || pendingKey !== null}
          >
            <UserPlus className="size-4" />
            {pendingKey === 'enrollment:invite' ? tCommon('working') : enrollsImmediately ? t('enroll') : t('invite')}
          </Button>
          {invitationNote && (
            <p
              id="student-invitation-note"
              className={cn(
                'text-xs md:col-span-2',
                membershipIsEligible ? 'text-muted-foreground' : 'text-destructive',
              )}
            >
              {invitationNote}
            </p>
          )}
        </form>
      )}

      <div className="mt-5">
        <div className="overflow-hidden rounded-lg border border-border bg-card">
          {enrollments === undefined ? (
            <B2BTableLoading />
          ) : enrollments.length === 0 ? (
            <B2BEmptyState icon={Users} message={t('empty')} />
          ) : (
            <>
              <B2BTableToolbar
                search={table.search}
                onSearchChange={table.setSearch}
                status={table.status}
                onStatusChange={table.setStatus}
                statusOptions={[
                  ...ENROLLMENT_STATUS_FILTERS.map((value) => ({ value, label: tStatuses(`enrollment.${value}`) })),
                  { value: 'expired', label: tStatuses('expired') },
                ]}
                resultCount={table.rows.length}
              />
              {table.rows.length === 0 ? (
                <B2BNoMatches onClear={table.clearFilters} />
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <B2BSortableHead
                        label={tCommon('email')}
                        sortKey="email"
                        sort={table.sort}
                        onToggle={table.toggleSortKey}
                      />
                      <B2BSortableHead
                        label={tCommon('status')}
                        sortKey="status"
                        sort={table.sort}
                        onToggle={table.toggleSortKey}
                      />
                      <TableHead className="max-md:hidden">{t('membership')}</TableHead>
                      <TableHead className="max-md:hidden">{t('invitedAt')}</TableHead>
                      <B2BSortableHead
                        className="max-md:hidden"
                        label={t('enrolledAt')}
                        sortKey="enrolledAt"
                        sort={table.sort}
                        onToggle={table.toggleSortKey}
                      />
                      {canManage && <TableHead className="w-14" aria-label={tCommon('actions')} />}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {table.rows.map((enrollment) => {
                      const displayStatus = getEnrollmentDisplayStatus(enrollment);
                      const expired = displayStatus === 'expired';
                      const organizationMembership = membershipByEmail.get(normalizeEmail(enrollment.email));
                      const lifecycleActions = getEnrollmentActions(enrollment, {
                        membership: organizationMembership,
                        canReinvite: !invitationsDisabled && !membershipDataLoading,
                      });
                      const actionItems: B2BAction[] = lifecycleActions.map((action) => {
                        if (action.kind === 'reinvite') {
                          return {
                            id: 'reinvite',
                            label: action.mode === 'immediate' ? tActions('reenroll') : tActions('reinvite'),
                            confirmation:
                              action.mode === 'immediate'
                                ? {
                                    title: t('reenrollConfirmTitle'),
                                    description: t('reenrollConfirmDescription', { email: enrollment.email }),
                                    confirmLabel: tActions('reenroll'),
                                    variant: 'default',
                                  }
                                : undefined,
                            onSelect: () => void onReinvite(enrollment),
                          };
                        }

                        const destructive = action.status === 'removed';
                        return {
                          id: `status:${action.status}`,
                          label: tActions(`enrollment.${action.status}`),
                          destructive,
                          confirmation: destructive
                            ? {
                                title: t('removeConfirmTitle'),
                                description: t('removeConfirmDescription', { email: enrollment.email }),
                                confirmLabel: tActions('enrollment.removed'),
                              }
                            : undefined,
                          onSelect: () => void onStatusChange(enrollment._id, action.status),
                        };
                      });

                      return (
                        <TableRow key={enrollment._id}>
                          <TableCell className="wrap-anywhere text-foreground">
                            <p>{enrollment.email}</p>
                            {/* On a phone these facts have no column of their own. */}
                            <div className="mt-1 space-y-1 text-xs text-muted-foreground md:hidden">
                              {organizationMembership && organizationMembership.status !== 'active' && (
                                <B2BStatusBadge
                                  label={`${t('membership')}: ${tStatuses(`membership.${organizationMembership.status}`)}`}
                                  tone={getStatusTone(organizationMembership.status)}
                                />
                              )}
                              <p>
                                {t('invitedAt')}:{' '}
                                {new Date(enrollment.invitedAt).toLocaleDateString(getIntlLocale(locale))}
                              </p>
                              {enrollment.enrolledAt && (
                                <p>
                                  {t('enrolledAt')}:{' '}
                                  {new Date(enrollment.enrolledAt).toLocaleDateString(getIntlLocale(locale))}
                                </p>
                              )}
                            </div>
                          </TableCell>
                          <TableCell>
                            <div className="space-y-1">
                              <B2BStatusBadge
                                label={tStatuses(
                                  displayStatus === 'expired' ? 'expired' : `enrollment.${displayStatus}`,
                                )}
                                tone={getStatusTone(displayStatus)}
                              />
                              {enrollment.status === 'invited' && !expired && (
                                <p className="text-xs text-muted-foreground">
                                  {t('expires', {
                                    date: new Date(invitationExpiresAt(enrollment)).toLocaleDateString(
                                      getIntlLocale(locale),
                                    ),
                                  })}
                                </p>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="max-md:hidden">
                            {organizationMembership ? (
                              <B2BStatusBadge
                                label={tStatuses(`membership.${organizationMembership.status}`)}
                                tone={getStatusTone(organizationMembership.status)}
                              />
                            ) : null}
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground max-md:hidden">
                            {new Date(enrollment.invitedAt).toLocaleDateString(getIntlLocale(locale))}
                          </TableCell>
                          <TableCell className="text-sm text-muted-foreground max-md:hidden">
                            {enrollment.enrolledAt &&
                              new Date(enrollment.enrolledAt).toLocaleDateString(getIntlLocale(locale))}
                          </TableCell>
                          {canManage && (
                            <TableCell>
                              {actionItems.length > 0 && (
                                <B2BActionMenu
                                  label={t('changeStatus', { email: enrollment.email })}
                                  actions={actionItems}
                                  disabled={pendingKey !== null}
                                />
                              )}
                            </TableCell>
                          )}
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              )}
            </>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirmEnrollmentEmail !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmEnrollmentEmail(null);
        }}
        title={t('enrollConfirmTitle')}
        description={t('enrollConfirmDescription', { email: confirmEnrollmentEmail ?? '' })}
        confirmLabel={t('enroll')}
        variant="default"
        onConfirm={() => {
          if (confirmEnrollmentEmail) void submitInvite(confirmEnrollmentEmail);
        }}
      />
    </section>
  );
}

function CohortAccessDenied() {
  const t = useTranslations('b2b.cohort');
  return (
    <div className="py-20 text-center">
      <GraduationCap className="mx-auto size-8 text-muted-foreground" />
      <h1 className="mt-4 font-display text-2xl font-extrabold text-foreground">{t('notFoundTitle')}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{t('notFoundDescription')}</p>
      <Button asChild variant="outline" className="mt-6">
        <Link href="/organizations">
          <ArrowLeft className="size-4" />
          {t('back')}
        </Link>
      </Button>
    </div>
  );
}

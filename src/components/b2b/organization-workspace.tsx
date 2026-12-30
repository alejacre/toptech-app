'use client';

import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from 'convex/react';
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  Building2,
  CalendarDays,
  Edit3,
  Plus,
  RotateCcw,
  UserPlus,
  Users,
} from 'lucide-react';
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
import { STATUS_COLORS, type StatusColorKey } from '@/lib/constants/design-tokens';
import { cn } from '@/lib/utils';
import { getIntlLocale } from '@/lib/utils/locale';
import { dateInputToTimestamp, formatDateRange } from '@/lib/b2b/dates';
import type { FilterAccessors, SortAccessors, SortState } from '@/lib/b2b/table-controls';
import {
  canManageOrganization,
  getMembershipActions,
  isInvitationExpired,
  isOrganizationOwner,
  type B2BOrganizationRow,
  type MembershipStatus,
  type OrganizationMembershipSummary,
  type OrganizationRole,
} from '@/lib/b2b/access';
import { invitationExpiresAt } from '../../../convex/lib/organizationInvitations';
import { organizationStatus } from '../../../convex/lib/organizationRules';
import { useB2BWorkspace } from './b2b-provider';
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

type MutationResult = Promise<boolean>;

type MemberSortKey = 'email' | 'role' | 'status' | 'invitedAt';

/** Status as rendered in the badge: an expired invitation is filtered as `expired`, not `invited`. */
function getMembershipDisplayStatus(member: OrganizationMembershipSummary): MembershipStatus | 'expired' {
  return isInvitationExpired(member) ? 'expired' : member.status;
}

const MEMBERSHIP_STATUS_FILTERS: MembershipStatus[] = ['invited', 'active', 'suspended', 'revoked'];
const MEMBER_FILTER_ACCESSORS: FilterAccessors<OrganizationMembershipSummary> = {
  getEmail: (member) => member.email,
  getStatus: getMembershipDisplayStatus,
};
const MEMBER_SORT_ACCESSORS: SortAccessors<OrganizationMembershipSummary, MemberSortKey> = {
  email: (member) => member.email,
  role: (member) => member.role,
  status: getMembershipDisplayStatus,
  invitedAt: (member) => member.invitedAt,
};
const MEMBER_DEFAULT_SORT: SortState<MemberSortKey> = { key: 'invitedAt', direction: 'desc' };

interface OrganizationWorkspaceViewProps {
  access: B2BOrganizationRow;
  memberships: OrganizationMembershipSummary[] | undefined;
  cohorts: Doc<'cohorts'>[] | undefined;
  pendingKey: string | null;
  feedback: B2BOperationFeedback | null;
  onUpdateOrganization: (input: { name: string; slug: string }) => MutationResult;
  onSetArchived: (archived: boolean) => MutationResult;
  onInviteMember: (input: { email: string; role: OrganizationRole }) => MutationResult;
  onUpdateMemberRole: (membershipId: Id<'organizationMemberships'>, role: OrganizationRole) => MutationResult;
  onUpdateMemberStatus: (membershipId: Id<'organizationMemberships'>, status: MembershipStatus) => MutationResult;
  onResendInvitationEmail: (membershipId: Id<'organizationMemberships'>) => MutationResult;
  onReinviteMember: (membership: OrganizationMembershipSummary) => MutationResult;
  onCreateCohort: (input: { name: string; startsAt?: number; endsAt?: number }) => MutationResult;
}

export function OrganizationWorkspace({ organizationId }: { organizationId: Id<'organizations'> }) {
  const t = useTranslations('b2b.organization');
  const { organizations } = useB2BWorkspace();
  const access = organizations.find((row) => row.organization._id === organizationId);
  const memberships = useQuery(api.organizationMemberships.listForOrganization, access ? { organizationId } : 'skip');
  const cohorts = useQuery(api.cohorts.listForOrganization, access ? { organizationId } : 'skip');

  const updateOrganization = useMutation(api.organizations.update);
  const setArchived = useMutation(api.organizations.setArchived);
  const inviteMember = useMutation(api.organizationMemberships.invite);
  const updateMemberRole = useMutation(api.organizationMemberships.updateRole);
  const updateMemberStatus = useMutation(api.organizationMemberships.updateStatus);
  const resendInvitationEmail = useMutation(api.organizationMemberships.resendInvitationEmail);
  const createCohort = useMutation(api.cohorts.create);

  const { feedback, pendingKey, runOperation } = useB2BOperation();

  if (!access) {
    return <OrganizationAccessDenied />;
  }

  return (
    <OrganizationWorkspaceView
      access={access}
      memberships={memberships}
      cohorts={cohorts}
      pendingKey={pendingKey}
      feedback={feedback}
      onUpdateOrganization={({ name, slug }) =>
        runOperation('organization:update', () => updateOrganization({ organizationId, name, slug }), {
          success: t('updated'),
          error: t('updateError'),
        })
      }
      onSetArchived={(archived) =>
        runOperation('organization:archive', () => setArchived({ organizationId, archived }), {
          success: archived ? t('archived') : t('restored'),
          error: t('archiveError'),
        })
      }
      onInviteMember={({ email, role }) =>
        runOperation('member:invite', () => inviteMember({ organizationId, email, role }), {
          success: t('members.invitationCreated'),
          error: t('members.invitationError'),
        })
      }
      onUpdateMemberRole={(membershipId, role) =>
        runOperation(`member:${membershipId}:role`, () => updateMemberRole({ membershipId, role }), {
          success: t('members.roleUpdated'),
          error: t('members.roleUpdateError'),
        })
      }
      onUpdateMemberStatus={(membershipId, status) =>
        runOperation(`member:${membershipId}:status`, () => updateMemberStatus({ membershipId, status }), {
          success: t('members.statusUpdated'),
          error: t('members.statusUpdateError'),
        })
      }
      onResendInvitationEmail={(membershipId) =>
        runOperation(`member:${membershipId}:email`, () => resendInvitationEmail({ membershipId }), {
          success: t('members.emailQueued'),
          error: t('members.emailQueueError'),
        })
      }
      onReinviteMember={(membership) =>
        runOperation(
          `member:${membership._id}:reinvite`,
          () => inviteMember({ organizationId, email: membership.email, role: membership.role }),
          {
            success: t('members.invitationRenewed'),
            error: t('members.invitationError'),
          },
        )
      }
      onCreateCohort={({ name, startsAt, endsAt }) =>
        runOperation('cohort:create', () => createCohort({ organizationId, name, startsAt, endsAt }), {
          success: t('cohorts.created'),
          error: t('cohorts.createError'),
        })
      }
    />
  );
}

export function OrganizationWorkspaceView({
  access,
  memberships,
  cohorts,
  pendingKey,
  feedback,
  onUpdateOrganization,
  onSetArchived,
  onInviteMember,
  onUpdateMemberRole,
  onUpdateMemberStatus,
  onResendInvitationEmail,
  onReinviteMember,
  onCreateCohort,
}: OrganizationWorkspaceViewProps) {
  const t = useTranslations('b2b.organization');
  const tCommon = useTranslations('b2b.common');
  const tRoles = useTranslations('b2b.roles');
  const tStatuses = useTranslations('b2b.statuses');
  const { organization, membership } = access;
  const canManage = canManageOrganization(membership.role);
  const owner = isOrganizationOwner(access);
  const status = organizationStatus(organization);
  const [editing, setEditing] = useState(false);
  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false);

  return (
    <div className="space-y-10">
      <header>
        <Link
          href="/organizations"
          className="mb-4 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          {tCommon('backToOrganizations')}
        </Link>

        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="font-display text-2xl font-extrabold text-foreground sm:text-3xl">{organization.name}</h1>
              {status !== 'active' && <B2BStatusBadge label={tStatuses(`organization.${status}`)} />}
            </div>
            <p className="mt-2 flex flex-wrap gap-x-4 text-sm text-muted-foreground">
              <span>{tRoles(membership.role)}</span>
              {owner && <span>{t('owner')}</span>}
              {!canManage && <span>{tCommon('readOnly')}</span>}
            </p>
          </div>

          {canManage && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => setEditing((value) => !value)}>
                <Edit3 className="size-4" />
                {editing ? tCommon('cancel') : t('edit')}
              </Button>
              {owner &&
                (status === 'active' ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-destructive hover:text-destructive"
                    onClick={() => setArchiveConfirmOpen(true)}
                  >
                    <Archive className="size-4" />
                    {t('archive')}
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={pendingKey !== null}
                    onClick={() => void onSetArchived(false)}
                  >
                    <RotateCcw className="size-4" />
                    {t('restore')}
                  </Button>
                ))}
            </div>
          )}
        </div>
      </header>

      {feedback && <OperationFeedback feedback={feedback} />}

      {status === 'archived' && (
        <B2BWarningNotice className="text-sm text-warning">{t('archivedNotice')}</B2BWarningNotice>
      )}

      {editing && canManage && (
        <OrganizationSettingsForm
          organization={organization}
          pending={pendingKey !== null}
          onSubmit={async (input) => {
            const updated = await onUpdateOrganization(input);
            if (updated) setEditing(false);
            return updated;
          }}
        />
      )}

      <MembersSection
        organization={organization}
        memberships={memberships}
        canManage={canManage}
        pendingKey={pendingKey}
        inviteIsPrimary={!editing}
        onInvite={onInviteMember}
        onRoleChange={onUpdateMemberRole}
        onStatusChange={onUpdateMemberStatus}
        onResendInvitationEmail={onResendInvitationEmail}
        onReinvite={onReinviteMember}
      />

      <CohortsSection
        organization={organization}
        cohorts={cohorts}
        canManage={canManage}
        pendingKey={pendingKey}
        onCreate={onCreateCohort}
      />

      <ConfirmDialog
        open={archiveConfirmOpen}
        onOpenChange={setArchiveConfirmOpen}
        title={t('archiveConfirmTitle')}
        description={t('archiveConfirmDescription')}
        confirmLabel={t('archive')}
        onConfirm={() => void onSetArchived(true)}
      />
    </div>
  );
}

function OrganizationSettingsForm({
  organization,
  pending,
  onSubmit,
}: {
  organization: Doc<'organizations'>;
  pending: boolean;
  onSubmit: (input: { name: string; slug: string }) => MutationResult;
}) {
  const t = useTranslations('b2b.organization');
  const tCommon = useTranslations('b2b.common');
  const [name, setName] = useState(organization.name);
  const [slug, setSlug] = useState(organization.slug);

  useAdjustOnChange(() => {
    setName(organization.name);
    setSlug(organization.slug);
  }, [organization.name, organization.slug]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    await onSubmit({ name, slug });
  }

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="rounded-lg border border-border bg-card p-4">
      <h2 className="mb-4 font-display font-bold text-foreground">{t('settingsTitle')}</h2>
      <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end">
        <B2BField label={t('name')} htmlFor="organization-name">
          <Input
            id="organization-name"
            className={B2B_FORM_INPUT_CLASS}
            value={name}
            onChange={(event) => setName(event.target.value)}
            minLength={2}
            maxLength={120}
            required
          />
        </B2BField>
        <B2BField label={t('slug')} htmlFor="organization-slug">
          <Input
            id="organization-slug"
            className={B2B_FORM_INPUT_CLASS}
            value={slug}
            onChange={(event) => setSlug(event.target.value)}
            pattern="[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])?"
            minLength={3}
            maxLength={63}
            required
          />
        </B2BField>
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? tCommon('working') : tCommon('save')}
        </Button>
      </div>
    </form>
  );
}

function MembersSection({
  organization,
  memberships,
  canManage,
  pendingKey,
  inviteIsPrimary,
  onInvite,
  onRoleChange,
  onStatusChange,
  onResendInvitationEmail,
  onReinvite,
}: {
  organization: Doc<'organizations'>;
  memberships: OrganizationMembershipSummary[] | undefined;
  canManage: boolean;
  pendingKey: string | null;
  /** False while the settings form is open, so its Save stays the one filled action. */
  inviteIsPrimary: boolean;
  onInvite: (input: { email: string; role: OrganizationRole }) => MutationResult;
  onRoleChange: (membershipId: Id<'organizationMemberships'>, role: OrganizationRole) => MutationResult;
  onStatusChange: (membershipId: Id<'organizationMemberships'>, status: MembershipStatus) => MutationResult;
  onResendInvitationEmail: (membershipId: Id<'organizationMemberships'>) => MutationResult;
  onReinvite: (membership: OrganizationMembershipSummary) => MutationResult;
}) {
  const t = useTranslations('b2b.organization.members');
  const tCommon = useTranslations('b2b.common');
  const tRoles = useTranslations('b2b.roles');
  const tStatuses = useTranslations('b2b.statuses');
  const tActions = useTranslations('b2b.actions');
  const locale = useLocale();
  const archived = organizationStatus(organization) === 'archived';
  const ownerId = organization.ownerUserId ?? organization.createdBy;
  const activeAdminCount =
    memberships?.filter((membership) => membership.role === 'org_admin' && membership.status === 'active').length ?? 0;
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<OrganizationRole>('student');
  const table = useTableControls({
    rows: memberships,
    statuses: [...MEMBERSHIP_STATUS_FILTERS, 'expired'],
    filterAccessors: MEMBER_FILTER_ACCESSORS,
    sortAccessors: MEMBER_SORT_ACCESSORS,
    defaultSort: MEMBER_DEFAULT_SORT,
  });

  async function handleInvite(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const invited = await onInvite({ email, role });
    if (invited) setEmail('');
  }

  return (
    <section aria-labelledby="members-heading">
      <h2 id="members-heading" className="font-display text-lg font-bold text-foreground">
        {t('title')}
      </h2>

      {canManage && (
        <form
          onSubmit={(event) => void handleInvite(event)}
          className="mt-5 grid gap-3 rounded-lg border border-border bg-card p-4 md:grid-cols-[minmax(0,1fr)_180px_auto] md:items-end"
        >
          <B2BField label={t('inviteEmail')} htmlFor="member-email" hint={t('deliveryNote')}>
            <Input
              id="member-email"
              className={B2B_FORM_INPUT_CLASS}
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder={t('emailPlaceholder')}
              required
              disabled={archived}
            />
          </B2BField>
          <B2BField label={t('inviteRole')} htmlFor="member-role">
            <NativeSelect
              id="member-role"
              value={role}
              onChange={(event) => setRole(event.target.value as OrganizationRole)}
              className={B2B_FORM_INPUT_CLASS}
              disabled={archived}
            >
              <option value="student">{tRoles('student')}</option>
              <option value="coordinator">{tRoles('coordinator')}</option>
              <option value="org_admin">{tRoles('org_admin')}</option>
            </NativeSelect>
          </B2BField>
          <Button
            type="submit"
            variant={inviteIsPrimary ? 'default' : 'outline'}
            size="lg"
            disabled={archived || pendingKey !== null}
          >
            <UserPlus className="size-4" />
            {pendingKey === 'member:invite' ? tCommon('working') : t('invite')}
          </Button>
        </form>
      )}

      <div className="mt-5 overflow-hidden rounded-lg border border-border bg-card">
        {memberships === undefined ? (
          <B2BTableLoading />
        ) : memberships.length === 0 ? (
          <B2BEmptyState icon={Users} message={t('empty')} />
        ) : (
          <>
            <B2BTableToolbar
              search={table.search}
              onSearchChange={table.setSearch}
              status={table.status}
              onStatusChange={table.setStatus}
              statusOptions={[
                ...MEMBERSHIP_STATUS_FILTERS.map((value) => ({ value, label: tStatuses(`membership.${value}`) })),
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
                      label={tCommon('role')}
                      sortKey="role"
                      sort={table.sort}
                      onToggle={table.toggleSortKey}
                    />
                    <B2BSortableHead
                      className="max-md:hidden"
                      label={tCommon('status')}
                      sortKey="status"
                      sort={table.sort}
                      onToggle={table.toggleSortKey}
                    />
                    <B2BSortableHead
                      className="max-md:hidden"
                      label={t('invitedAt')}
                      sortKey="invitedAt"
                      sort={table.sort}
                      onToggle={table.toggleSortKey}
                    />
                    {canManage && <TableHead className="w-14" aria-label={tCommon('actions')} />}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {table.rows.map((member) => {
                    const owner = member.userId === ownerId;
                    const displayStatus = getMembershipDisplayStatus(member);
                    const statusLabel = tStatuses(
                      displayStatus === 'expired' ? 'expired' : `membership.${displayStatus}`,
                    );
                    const expired = displayStatus === 'expired';
                    const protectedAdmin =
                      member.role === 'org_admin' && member.status === 'active' && activeAdminCount <= 1;
                    const lifecycleActions = getMembershipActions(member, {
                      owner,
                      canReinvite: !archived,
                      protectedAdmin,
                    });
                    const actionItems: B2BAction[] = lifecycleActions.map((action) => {
                      if (action.kind === 'reinvite') {
                        return {
                          id: 'reinvite',
                          label: tActions('reinvite'),
                          onSelect: () => void onReinvite(member),
                        };
                      }

                      const destructive = action.status === 'revoked';
                      return {
                        id: `status:${action.status}`,
                        label: tActions(`membership.${action.status}`),
                        destructive,
                        confirmation: destructive
                          ? {
                              title: t('revokeConfirmTitle'),
                              description: t('revokeConfirmDescription', { email: member.email }),
                              confirmLabel: tActions('membership.revoked'),
                            }
                          : undefined,
                        onSelect: () => void onStatusChange(member._id, action.status),
                      };
                    });
                    if (
                      member.status === 'invited' &&
                      !expired &&
                      !owner &&
                      member.invitationEmailStatus !== 'pending'
                    ) {
                      actionItems.unshift({
                        id: 'resend-email',
                        label:
                          member.invitationEmailStatus === undefined || member.invitationEmailStatus === 'failed'
                            ? t('sendEmail')
                            : t('resendEmail'),
                        onSelect: () => void onResendInvitationEmail(member._id),
                      });
                    }

                    return (
                      <TableRow key={member._id}>
                        <TableCell>
                          <div className="md:min-w-44">
                            <p className="font-normal wrap-anywhere text-foreground">{member.email}</p>
                            {owner && <StatusLine label={t('owner')} tone="neutral" />}
                            {member.status === 'invited' && (
                              <InvitationEmailStatus
                                status={member.invitationEmailStatus}
                                pendingLabel={t('emailDelivery.pending')}
                                failedLabel={t('emailDelivery.failed')}
                                notSentLabel={t('emailDelivery.notSent')}
                              />
                            )}
                            {/* On a phone the status has no column of its own. */}
                            {displayStatus !== 'active' && (
                              <B2BStatusBadge
                                className="mt-1 md:hidden"
                                label={statusLabel}
                                tone={getStatusTone(displayStatus)}
                              />
                            )}
                            <p className="mt-1 text-xs text-muted-foreground md:hidden">
                              {member.status === 'invited' && !expired
                                ? t('expires', {
                                    date: new Date(invitationExpiresAt(member)).toLocaleDateString(
                                      getIntlLocale(locale),
                                    ),
                                  })
                                : `${t('invitedAt')}: ${new Date(member.invitedAt).toLocaleDateString(getIntlLocale(locale))}`}
                            </p>
                          </div>
                        </TableCell>
                        <TableCell>
                          {canManage && !owner ? (
                            <div className="space-y-1">
                              <NativeSelect
                                wrapperClassName="min-w-32"
                                value={member.role}
                                onChange={(event) =>
                                  void onRoleChange(member._id, event.target.value as OrganizationRole)
                                }
                                aria-label={t('changeRole', { email: member.email })}
                                aria-describedby={protectedAdmin ? `member-${member._id}-admin-protection` : undefined}
                                className={B2B_FORM_INPUT_CLASS}
                                disabled={pendingKey !== null || protectedAdmin}
                              >
                                <option value="student">{tRoles('student')}</option>
                                <option value="coordinator">{tRoles('coordinator')}</option>
                                <option value="org_admin">{tRoles('org_admin')}</option>
                              </NativeSelect>
                              {protectedAdmin && (
                                <p
                                  id={`member-${member._id}-admin-protection`}
                                  className="max-w-48 text-xs text-muted-foreground"
                                >
                                  {t('lastAdminProtected')}
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="text-sm text-foreground">{tRoles(member.role)}</span>
                          )}
                        </TableCell>
                        <TableCell className="max-md:hidden">
                          <div className="space-y-1">
                            <B2BStatusBadge label={statusLabel} tone={getStatusTone(displayStatus)} />
                            {member.status === 'invited' && !expired && (
                              <p className="text-xs text-muted-foreground">
                                {t('expires', {
                                  date: new Date(invitationExpiresAt(member)).toLocaleDateString(getIntlLocale(locale)),
                                })}
                              </p>
                            )}
                          </div>
                        </TableCell>
                        <TableCell className="text-sm text-muted-foreground max-md:hidden">
                          {new Date(member.invitedAt).toLocaleDateString(getIntlLocale(locale))}
                        </TableCell>
                        {canManage && (
                          <TableCell>
                            {actionItems.length > 0 && (
                              <B2BActionMenu
                                label={t('changeStatus', { email: member.email })}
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
    </section>
  );
}

/** The invitation email, unless it went out as expected. */
function InvitationEmailStatus({
  status,
  pendingLabel,
  failedLabel,
  notSentLabel,
}: {
  status: Doc<'organizationMemberships'>['invitationEmailStatus'];
  pendingLabel: string;
  failedLabel: string;
  notSentLabel: string;
}) {
  if (status === 'sent') return null;
  if (status === 'pending') return <StatusLine label={pendingLabel} tone="neutral" />;
  if (status === 'failed') return <StatusLine label={failedLabel} tone="danger" />;
  return <StatusLine label={notSentLabel} tone="warning" />;
}

/** Line under a member's email (owner, invitation delivery). */
function StatusLine({ label, tone }: { label: string; tone: StatusColorKey }) {
  return <p className={cn('mt-1 text-xs', STATUS_COLORS[tone].text)}>{label}</p>;
}

function CohortsSection({
  organization,
  cohorts,
  canManage,
  pendingKey,
  onCreate,
}: {
  organization: Doc<'organizations'>;
  cohorts: Doc<'cohorts'>[] | undefined;
  canManage: boolean;
  pendingKey: string | null;
  onCreate: (input: { name: string; startsAt?: number; endsAt?: number }) => MutationResult;
}) {
  const t = useTranslations('b2b.organization.cohorts');
  const tCommon = useTranslations('b2b.common');
  const tStatuses = useTranslations('b2b.statuses');
  const locale = useLocale();
  const archived = organizationStatus(organization) === 'archived';
  const [name, setName] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [dateError, setDateError] = useState(false);

  async function handleCreate(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const start = startsAt ? dateInputToTimestamp(startsAt) : undefined;
    const end = endsAt ? dateInputToTimestamp(endsAt) : undefined;
    if (start !== undefined && end !== undefined && end < start) {
      setDateError(true);
      return;
    }
    setDateError(false);
    const created = await onCreate({ name, startsAt: start, endsAt: end });
    if (created) {
      setName('');
      setStartsAt('');
      setEndsAt('');
    }
  }

  return (
    <section aria-labelledby="cohorts-heading">
      <h2 id="cohorts-heading" className="font-display text-lg font-bold text-foreground">
        {t('title')}
      </h2>

      {canManage && (
        <form
          onSubmit={(event) => void handleCreate(event)}
          className="mt-5 rounded-lg border border-border bg-card p-4"
        >
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_170px_170px_auto] md:items-end">
            <B2BField label={t('name')} htmlFor="cohort-name">
              <Input
                id="cohort-name"
                className={B2B_FORM_INPUT_CLASS}
                value={name}
                onChange={(event) => setName(event.target.value)}
                minLength={2}
                maxLength={120}
                required
                disabled={archived}
              />
            </B2BField>
            <B2BField label={t('startsAt')} htmlFor="cohort-start">
              <Input
                id="cohort-start"
                className={B2B_FORM_INPUT_CLASS}
                type="date"
                value={startsAt}
                onChange={(event) => setStartsAt(event.target.value)}
                disabled={archived}
              />
            </B2BField>
            <B2BField label={t('endsAt')} htmlFor="cohort-end">
              <Input
                id="cohort-end"
                className={B2B_FORM_INPUT_CLASS}
                type="date"
                value={endsAt}
                onChange={(event) => setEndsAt(event.target.value)}
                disabled={archived}
              />
            </B2BField>
            {/* Inviting members is the page's filled action. */}
            <Button type="submit" variant="outline" size="lg" disabled={archived || pendingKey !== null}>
              <Plus className="size-4" />
              {pendingKey === 'cohort:create' ? tCommon('working') : t('create')}
            </Button>
          </div>
          {dateError && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {t('invalidDates')}
            </p>
          )}
        </form>
      )}

      <div className="mt-5 overflow-hidden rounded-lg border border-border bg-card">
        {cohorts === undefined ? (
          <B2BTableLoading />
        ) : cohorts.length === 0 ? (
          <B2BEmptyState icon={CalendarDays} message={t('empty')} />
        ) : (
          <ul className="divide-y divide-border">
            {cohorts.map((cohort) => (
              <li key={cohort._id}>
                <Link
                  href={`/organizations/${organization._id}/cohorts/${cohort._id}`}
                  className="flex min-h-16 items-center gap-4 px-4 py-3 transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-3 text-foreground">
                      {cohort.name}
                      {cohort.status !== 'active' && (
                        <B2BStatusBadge
                          label={tStatuses(`cohort.${cohort.status}`)}
                          tone={getStatusTone(cohort.status)}
                        />
                      )}
                    </span>
                    {(cohort.startsAt || cohort.endsAt) && (
                      <span className="mt-1 block text-xs text-muted-foreground">
                        {formatDateRange(cohort.startsAt, cohort.endsAt, locale, tCommon('notSet'))}
                      </span>
                    )}
                  </span>
                  <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function OrganizationAccessDenied() {
  const t = useTranslations('b2b.organization');
  return (
    <div className="py-20 text-center">
      <Building2 className="mx-auto size-8 text-muted-foreground" />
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

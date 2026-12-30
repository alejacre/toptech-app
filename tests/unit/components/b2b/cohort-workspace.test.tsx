import React from 'react';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Doc, Id } from '../../../../convex/_generated/dataModel';
import { render } from '../../../utils/render';
import { CohortWorkspaceView } from '@/components/b2b/cohort-workspace';
import type { B2BOrganizationRow } from '@/lib/b2b/access';

const organizationId = 'organization-1' as Id<'organizations'>;
const ownerId = 'owner-1' as Id<'users'>;
const cohortId = 'cohort-1' as Id<'cohorts'>;
const enrollmentId = 'enrollment-1' as Id<'cohortEnrollments'>;

const organization = {
  _id: organizationId,
  _creationTime: 1,
  name: 'Example Academy',
  slug: 'example-academy',
  status: 'active',
  ownerUserId: ownerId,
  createdBy: ownerId,
  createdAt: 1,
  updatedAt: 1,
} satisfies Doc<'organizations'>;

const cohort = {
  _id: cohortId,
  _creationTime: 1,
  organizationId,
  name: 'Spring 2026',
  status: 'active',
  createdBy: ownerId,
  createdAt: 1,
  updatedAt: 1,
} satisfies Doc<'cohorts'>;

const studentMembership = {
  _id: 'membership-student' as Id<'organizationMemberships'>,
  _creationTime: 1,
  organizationId,
  email: 'student@example.com',
  userId: 'student-1' as Id<'users'>,
  role: 'student',
  status: 'active',
  invitedBy: ownerId,
  invitedAt: 1,
  acceptedAt: 1,
  updatedAt: 1,
} satisfies Doc<'organizationMemberships'>;

const enrollment = {
  _id: enrollmentId,
  _creationTime: 1,
  organizationId,
  cohortId,
  email: 'student@example.com',
  userId: 'student-1' as Id<'users'>,
  status: 'active',
  invitedBy: ownerId,
  invitedAt: 1,
  enrolledAt: 2,
  updatedAt: 2,
} satisfies Doc<'cohortEnrollments'>;

function access(role: 'org_admin' | 'coordinator'): B2BOrganizationRow {
  return {
    organization,
    membership: {
      _id: `membership-${role}` as Id<'organizationMemberships'>,
      _creationTime: 1,
      organizationId,
      email: `${role}@example.com`,
      userId: role === 'org_admin' ? ownerId : ('coordinator-1' as Id<'users'>),
      role,
      status: 'active',
      invitedBy: ownerId,
      invitedAt: 1,
      acceptedAt: 1,
      updatedAt: 1,
    },
  };
}

function props(role: 'org_admin' | 'coordinator') {
  return {
    access: access(role),
    cohort,
    enrollments: [enrollment],
    memberships: [studentMembership],
    pendingKey: null,
    feedback: null,
    onUpdateCohort: vi.fn().mockResolvedValue(true),
    onInviteStudent: vi.fn().mockResolvedValue(true),
    onUpdateEnrollmentStatus: vi.fn().mockResolvedValue(true),
    onReinviteEnrollment: vi.fn().mockResolvedValue(true),
  };
}

describe('CohortWorkspaceView', () => {
  it('lets org_admin invite students and use the enrollment transition actions', async () => {
    const user = userEvent.setup();
    const viewProps = props('org_admin');
    render(<CohortWorkspaceView {...viewProps} />);

    await user.type(screen.getByLabelText('inviteEmail'), 'new-student@example.com');
    await user.click(screen.getByRole('button', { name: 'invite' }));
    await waitFor(() => expect(viewProps.onInviteStudent).toHaveBeenCalledWith('new-student@example.com'));

    await user.click(screen.getByRole('button', { name: 'changeStatus' }));
    await user.click(screen.getByRole('menuitem', { name: 'enrollment.completed' }));
    await waitFor(() => expect(viewProps.onUpdateEnrollmentStatus).toHaveBeenCalledWith(enrollmentId, 'completed'));
  });

  it('explains a draft cohort and lets org_admin activate it in one click', async () => {
    const user = userEvent.setup();
    const viewProps = {
      ...props('org_admin'),
      cohort: { ...cohort, status: 'draft' as const, startsAt: 10, endsAt: 20 },
    };
    render(<CohortWorkspaceView {...viewProps} />);

    expect(screen.getByText('draftNotice')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'activate' }));
    await waitFor(() =>
      expect(viewProps.onUpdateCohort).toHaveBeenCalledWith({
        name: 'Spring 2026',
        status: 'active',
        startsAt: 10,
        endsAt: 20,
      }),
    );
  });

  it('shows the draft notice to coordinators without the activation action', () => {
    render(<CohortWorkspaceView {...props('coordinator')} cohort={{ ...cohort, status: 'draft' }} />);

    expect(screen.getByText('draftNotice')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'activate' })).not.toBeInTheDocument();
  });

  it('hides the draft notice once the cohort is active', () => {
    render(<CohortWorkspaceView {...props('org_admin')} />);

    expect(screen.queryByText('draftNotice')).not.toBeInTheDocument();
  });

  it('keeps coordinator access read-only, with each student fact in the table', () => {
    render(<CohortWorkspaceView {...props('coordinator')} />);

    expect(screen.getByText('readOnly')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'edit' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'invite' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('status')).not.toBeInTheDocument();
    expect(screen.getByLabelText('filters.attention')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'changeStatus' })).not.toBeInTheDocument();

    const row = screen.getByRole('row', { name: /student@example\.com/ });
    const day = (ts: number) => new Date(ts).toLocaleDateString('es-ES');
    expect(row).toHaveTextContent('membership.active');
    expect(row).toHaveTextContent(day(enrollment.invitedAt));
    expect(row).toHaveTextContent(day(enrollment.enrolledAt));
  });

  it('confirms when an active organization member will be enrolled immediately', async () => {
    const user = userEvent.setup();
    const viewProps = props('org_admin');
    render(<CohortWorkspaceView {...viewProps} enrollments={[]} />);

    await user.type(screen.getByLabelText('inviteEmail'), studentMembership.email);
    expect(screen.getByText('immediateEnrollmentNote')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'enroll' }));

    expect(screen.getByRole('heading', { name: 'enrollConfirmTitle' })).toBeInTheDocument();
    expect(viewProps.onInviteStudent).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'enroll' }));
    await waitFor(() => expect(viewProps.onInviteStudent).toHaveBeenCalledWith(studentMembership.email));
  });

  it('waits for membership context before enabling invitations or recovery actions', () => {
    const removedEnrollment = { ...enrollment, status: 'removed' as const };
    render(<CohortWorkspaceView {...props('org_admin')} memberships={undefined} enrollments={[removedEnrollment]} />);

    expect(screen.getByRole('button', { name: 'invite' })).toBeDisabled();
    expect(screen.getByText('membershipLoading')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'changeStatus' })).not.toBeInTheDocument();
  });

  it('blocks enrollment for an active membership without a linked account', async () => {
    const user = userEvent.setup();
    const unlinkedMembership = { ...studentMembership, userId: undefined };
    render(<CohortWorkspaceView {...props('org_admin')} memberships={[unlinkedMembership]} enrollments={[]} />);

    await user.type(screen.getByLabelText('inviteEmail'), unlinkedMembership.email);

    expect(screen.getByRole('button', { name: 'invite' })).toBeDisabled();
    expect(screen.getByText('ineligibleMembership')).toBeInTheDocument();
  });

  it('confirms removal before invoking the destructive enrollment transition', async () => {
    const user = userEvent.setup();
    const viewProps = props('org_admin');
    render(<CohortWorkspaceView {...viewProps} />);

    await user.click(screen.getByRole('button', { name: 'changeStatus' }));
    await user.click(screen.getByRole('menuitem', { name: 'enrollment.removed' }));
    expect(screen.getByRole('heading', { name: 'removeConfirmTitle' })).toBeInTheDocument();
    expect(viewProps.onUpdateEnrollmentStatus).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'enrollment.removed' }));
    await waitFor(() => expect(viewProps.onUpdateEnrollmentStatus).toHaveBeenCalledWith(enrollmentId, 'removed'));
  });

  it('renders a durable empty enrollment state', () => {
    render(<CohortWorkspaceView {...props('org_admin')} enrollments={[]} />);

    expect(screen.getByText('empty')).toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
  });

  describe('enrollments table controls', () => {
    const pendingEnrollment = {
      ...enrollment,
      _id: 'enrollment-pending' as Id<'cohortEnrollments'>,
      email: 'pending@example.com',
      userId: undefined,
      status: 'invited' as const,
      enrolledAt: undefined,
      invitedAt: 4,
      expiresAt: Date.now() + 60_000,
    };
    const earlierEnrollment = {
      ...enrollment,
      _id: 'enrollment-alpha' as Id<'cohortEnrollments'>,
      email: 'alpha@example.com',
      userId: 'student-3' as Id<'users'>,
      enrolledAt: 3,
    };
    const roster = [enrollment, pendingEnrollment, earlierEnrollment];

    function renderedEmails(): string[] {
      const table = screen.getByRole('columnheader', { name: /email/ }).closest('table');
      if (!table) throw new Error('enrollments table not rendered');
      return within(table.tBodies[0])
        .getAllByRole('row')
        .map((row) => within(row).getByText(/@example\.com$/).textContent ?? '');
    }

    it('narrows the roster by email search and by enrollment status', async () => {
      const user = userEvent.setup();
      render(<CohortWorkspaceView {...props('coordinator')} enrollments={roster} />);

      await user.type(screen.getByRole('searchbox', { name: 'searchByEmail' }), 'ALPHA');
      expect(renderedEmails()).toEqual(['alpha@example.com']);

      await user.clear(screen.getByRole('searchbox', { name: 'searchByEmail' }));
      await user.selectOptions(screen.getByLabelText('filterStatus'), 'invited');
      expect(renderedEmails()).toEqual(['pending@example.com']);

      await user.selectOptions(screen.getByLabelText('filterStatus'), 'removed');
      expect(screen.getByText('noMatches')).toBeInTheDocument();
    });

    it('sorts most recent enrollments first with pending rows last, and re-sorts by email on click', async () => {
      const user = userEvent.setup();
      render(<CohortWorkspaceView {...props('org_admin')} enrollments={roster} />);

      const emailHead = screen.getByRole('columnheader', { name: /email/ });
      const enrolledHead = screen.getByRole('columnheader', { name: /enrolledAt/ });
      expect(enrolledHead).toHaveAttribute('aria-sort', 'descending');
      expect(renderedEmails()).toEqual(['alpha@example.com', 'student@example.com', 'pending@example.com']);

      await user.click(within(emailHead).getByRole('button'));
      expect(emailHead).toHaveAttribute('aria-sort', 'ascending');
      expect(enrolledHead).toHaveAttribute('aria-sort', 'none');
      expect(renderedEmails()).toEqual(['alpha@example.com', 'pending@example.com', 'student@example.com']);

      await user.click(within(emailHead).getByRole('button'));
      expect(emailHead).toHaveAttribute('aria-sort', 'descending');
      expect(renderedEmails()).toEqual(['student@example.com', 'pending@example.com', 'alpha@example.com']);
    });

    it('keeps the enrollment actions on filtered rows and restores every row when filters are cleared', async () => {
      const user = userEvent.setup();
      const viewProps = props('org_admin');
      render(<CohortWorkspaceView {...viewProps} enrollments={roster} />);

      await user.type(screen.getByRole('searchbox', { name: 'searchByEmail' }), 'student@');
      expect(renderedEmails()).toEqual(['student@example.com']);
      await user.click(screen.getByRole('button', { name: 'changeStatus' }));
      await user.click(screen.getByRole('menuitem', { name: 'enrollment.completed' }));
      await waitFor(() => expect(viewProps.onUpdateEnrollmentStatus).toHaveBeenCalledWith(enrollmentId, 'completed'));

      await user.type(screen.getByRole('searchbox', { name: 'searchByEmail' }), '-nobody');
      expect(screen.getByText('noMatches')).toBeInTheDocument();
      expect(screen.queryByText('empty')).not.toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'clearFilters' }));
      expect(renderedEmails()).toEqual(['alpha@example.com', 'student@example.com', 'pending@example.com']);
    });
  });
});

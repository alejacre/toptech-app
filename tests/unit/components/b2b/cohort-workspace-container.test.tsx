import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getFunctionName } from 'convex/server';
import type { Doc, Id } from '../../../../convex/_generated/dataModel';
import type { B2BOrganizationRow } from '@/lib/b2b/access';

const mocks = vi.hoisted(() => ({
  useQuery: vi.fn(),
  useMutation: vi.fn(),
  useAction: vi.fn(),
  useB2BWorkspace: vi.fn(),
  updateCohort: vi.fn(),
  inviteStudent: vi.fn(),
  updateEnrollmentStatus: vi.fn(),
  getProgressReport: vi.fn(),
}));

vi.mock('convex/react', () => ({
  useQuery: (...args: unknown[]) => mocks.useQuery(...args),
  useMutation: (reference: unknown) => mocks.useMutation(reference),
  useAction: (reference: unknown) => mocks.useAction(reference),
}));

const organizationId = 'organization-container' as Id<'organizations'>;
const cohortId = 'cohort-container' as Id<'cohorts'>;
const ownerId = 'owner-container' as Id<'users'>;

const access = {
  organization: {
    _id: organizationId,
    _creationTime: 1,
    name: 'Container Academy',
    slug: 'container-academy',
    status: 'active',
    ownerUserId: ownerId,
    createdBy: ownerId,
    createdAt: 1,
    updatedAt: 1,
  },
  membership: {
    _id: 'membership-container-admin' as Id<'organizationMemberships'>,
    _creationTime: 1,
    organizationId,
    email: 'admin@example.com',
    userId: ownerId,
    role: 'org_admin',
    status: 'active',
    invitedBy: ownerId,
    invitedAt: 1,
    updatedAt: 1,
  },
} satisfies B2BOrganizationRow;

const cohort = {
  _id: cohortId,
  _creationTime: 1,
  organizationId,
  name: 'Container cohort',
  status: 'active',
  createdBy: ownerId,
  createdAt: 1,
  updatedAt: 1,
} satisfies Doc<'cohorts'>;

const studentMembership = {
  _id: 'membership-container-student' as Id<'organizationMemberships'>,
  _creationTime: 1,
  organizationId,
  email: 'student@example.com',
  userId: 'student-container' as Id<'users'>,
  role: 'student',
  status: 'active',
  invitedBy: ownerId,
  invitedAt: 1,
  updatedAt: 1,
} satisfies Doc<'organizationMemberships'>;

const enrollment = {
  _id: 'enrollment-container' as Id<'cohortEnrollments'>,
  _creationTime: 1,
  organizationId,
  cohortId,
  email: studentMembership.email,
  userId: studentMembership.userId,
  status: 'active',
  invitedBy: ownerId,
  invitedAt: 1,
  updatedAt: 1,
} satisfies Doc<'cohortEnrollments'>;

vi.mock('@/components/b2b/b2b-provider', () => ({
  useB2BWorkspace: () => mocks.useB2BWorkspace(),
}));

import { CohortWorkspace } from '@/components/b2b/cohort-workspace';

describe('CohortWorkspace container', () => {
  beforeEach(() => {
    mocks.useB2BWorkspace.mockReturnValue({ organizations: [access] });
    mocks.useQuery.mockImplementation((query) => {
      const functionName = getFunctionName(query);
      if (functionName === 'cohorts:getById') return cohort;
      if (functionName === 'cohortEnrollments:listForCohort') return [enrollment];
      if (functionName === 'organizationMemberships:listForOrganization') return [studentMembership];
      throw new Error('Unexpected query');
    });
    mocks.useMutation.mockImplementation((mutation) => {
      const functionName = getFunctionName(mutation);
      if (functionName === 'cohorts:update') return mocks.updateCohort;
      if (functionName === 'cohortEnrollments:inviteStudent') return mocks.inviteStudent;
      if (functionName === 'cohortEnrollments:updateStatus') return mocks.updateEnrollmentStatus;
      throw new Error('Unexpected mutation');
    });
    mocks.useAction.mockImplementation((action) => {
      if (getFunctionName(action) === 'cohorts:getProgressReport') return mocks.getProgressReport;
      throw new Error('Unexpected action');
    });
    mocks.updateCohort.mockResolvedValue({ success: true });
    mocks.inviteStudent.mockResolvedValue(enrollment._id);
    mocks.updateEnrollmentStatus.mockResolvedValue({ success: true });
  });

  it('queries structural tenant data without loading professional progress automatically', () => {
    render(<CohortWorkspace organizationId={organizationId} cohortId={cohortId} />);

    expect(mocks.useQuery.mock.calls.map(([query]) => getFunctionName(query))).toEqual([
      'cohorts:getById',
      'cohortEnrollments:listForCohort',
      'organizationMemberships:listForOrganization',
    ]);
    expect(mocks.getProgressReport).not.toHaveBeenCalled();
    expect(screen.getByText(studentMembership.email)).toBeInTheDocument();
    expect(screen.queryByText(/CV Roast|salary|application/i)).not.toBeInTheDocument();
  });

  it('adapts cohort, invitation, and enrollment actions to the Convex contracts', async () => {
    const user = userEvent.setup();
    render(<CohortWorkspace organizationId={organizationId} cohortId={cohortId} />);

    await user.click(screen.getByRole('button', { name: 'edit' }));
    const nameInput = screen.getByLabelText('name');
    await user.clear(nameInput);
    await user.type(nameInput, 'Updated cohort');
    await user.click(screen.getByRole('button', { name: 'save' }));

    await waitFor(() =>
      expect(mocks.updateCohort).toHaveBeenCalledWith({
        cohortId,
        name: 'Updated cohort',
        status: 'active',
        startsAt: undefined,
        endsAt: undefined,
      }),
    );

    await user.type(screen.getByLabelText('inviteEmail'), 'new-student@example.com');
    await user.click(screen.getByRole('button', { name: 'invite' }));
    await waitFor(() =>
      expect(mocks.inviteStudent).toHaveBeenCalledWith({
        cohortId,
        email: 'new-student@example.com',
      }),
    );

    await user.click(screen.getByRole('button', { name: 'changeStatus' }));
    await user.click(screen.getByRole('menuitem', { name: 'enrollment.completed' }));
    await waitFor(() =>
      expect(mocks.updateEnrollmentStatus).toHaveBeenCalledWith({
        enrollmentId: enrollment._id,
        status: 'completed',
      }),
    );
  });
});

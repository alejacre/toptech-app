import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Doc, Id } from '../../../../convex/_generated/dataModel';
import { render } from '../../../utils/render';
import { StudentOrganizationInvitationsView } from '@/components/b2b/student-organization-invitations';
import type { StudentInvitationRow } from '@/lib/b2b/access';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string, values?: Record<string, string>) =>
    values?.organization ? `${key}:${values.organization}` : key,
  useLocale: () => 'es',
}));

const organizationId = 'organization-student' as Id<'organizations'>;
const membershipId = 'membership-student' as Id<'organizationMemberships'>;

function invitation(
  status: Doc<'organizations'>['status'] = 'active',
  expiresAt = Date.now() + 60_000,
): StudentInvitationRow {
  return {
    organization: {
      _id: organizationId,
      _creationTime: 1,
      name: 'Student Academy',
      slug: 'student-academy',
      status,
      ownerUserId: 'owner-1' as Id<'users'>,
      createdBy: 'owner-1' as Id<'users'>,
      createdAt: 1,
      updatedAt: 1,
    },
    membership: {
      _id: membershipId,
      _creationTime: 1,
      organizationId,
      email: 'student@example.com',
      userId: 'student-1' as Id<'users'>,
      role: 'student',
      status: 'invited',
      invitedBy: 'owner-1' as Id<'users'>,
      invitedAt: Date.now(),
      expiresAt,
      updatedAt: 1,
    },
  };
}

describe('StudentOrganizationInvitationsView', () => {
  it('accepts a student invitation from the authenticated app surface', async () => {
    const user = userEvent.setup();
    const acceptInvitation = vi.fn().mockResolvedValue(true);
    render(
      <StudentOrganizationInvitationsView
        invitations={[invitation()]}
        feedback={null}
        pendingKey={null}
        onAcceptInvitation={acceptInvitation}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'acceptFor:Student Academy' }));

    await waitFor(() => expect(acceptInvitation).toHaveBeenCalledWith(membershipId));
  });

  it('does not offer acceptance while the organization is archived', () => {
    render(
      <StudentOrganizationInvitationsView
        invitations={[invitation('archived')]}
        feedback={null}
        pendingKey={null}
        onAcceptInvitation={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'acceptFor:Student Academy' })).toBeDisabled();
  });

  it('does not offer acceptance after an invitation expires while the page remains open', () => {
    render(
      <StudentOrganizationInvitationsView
        invitations={[invitation('active', Date.now() - 1)]}
        feedback={null}
        pendingKey={null}
        onAcceptInvitation={vi.fn()}
      />,
    );

    expect(screen.getByText('expired')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'acceptFor:Student Academy' })).toBeDisabled();
  });

  it('explains what accepting shares and where consent is managed before the student accepts', () => {
    render(
      <StudentOrganizationInvitationsView
        invitations={[invitation()]}
        feedback={null}
        pendingKey={null}
        onAcceptInvitation={vi.fn()}
      />,
    );

    const notice = screen.getByRole('note', { name: 'dataNotice.title' });
    // The three bullets state the access policy per role.
    for (const key of ['activates', 'orgAdmin', 'coordinator', 'neverShared']) {
      expect(within(notice).getByText(`dataNotice.${key}`)).toBeInTheDocument();
    }
    expect(within(notice).getByRole('link', { name: 'dataNotice.manageConsent' })).toHaveAttribute(
      'href',
      '/profile/privacy',
    );
    // The notice precedes the accept control in reading order.
    const accept = screen.getByRole('button', { name: 'acceptFor:Student Academy' });
    expect(notice.compareDocumentPosition(accept) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('does not show the data notice when there is nothing left to accept', () => {
    render(
      <StudentOrganizationInvitationsView
        invitations={[]}
        feedback={{ kind: 'success', message: 'accepted' }}
        pendingKey={null}
        onAcceptInvitation={vi.fn()}
      />,
    );

    expect(screen.queryByRole('note')).toBeNull();
  });

  it('keeps the final acceptance feedback mounted after the invitation list clears', () => {
    render(
      <StudentOrganizationInvitationsView
        invitations={[]}
        feedback={{ kind: 'success', message: 'accepted' }}
        pendingKey={null}
        onAcceptInvitation={vi.fn()}
      />,
    );

    expect(screen.getByRole('status')).toHaveTextContent('accepted');
  });
});

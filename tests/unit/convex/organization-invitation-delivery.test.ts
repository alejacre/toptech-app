// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, internal } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { getOrganizationInvitationIdempotencyKey } from '../../../convex/lib/organizationInvitationEmail';
import { makeConvexTest } from '../_convex-test-setup';
import { seedOrganization } from './b2b-test-helpers';

const sendMock = vi.hoisted(() => vi.fn());

vi.mock('resend', () => ({
  Resend: class {
    emails = { send: sendMock };
  },
}));

describe('organization invitation delivery', () => {
  beforeEach(() => {
    vi.stubEnv('RESEND_API_KEY', 're_test');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', '');
    vi.stubEnv('SITE_URL', 'https://preview.toptech.test/');
    sendMock.mockResolvedValue({
      data: { id: 'email_123' },
      error: null,
      headers: {},
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  it('sends the claimed attempt through Resend and records its provider id', async () => {
    const t = makeConvexTest();
    const ownerId = await t.run((ctx) =>
      ctx.db.insert('users', {
        email: 'owner.delivery@gmail.com',
        name: 'Delivery owner',
        createdAt: Date.now(),
      }),
    );
    const organizationId = await seedOrganization(t, ownerId, {
      name: 'Delivery Academy',
      slug: 'delivery-academy',
    });
    const membershipId = await t
      .withIdentity({ subject: ownerId as string })
      .mutation(api.organizationMemberships.invite, {
        organizationId,
        email: 'student.delivery@gmail.com',
        role: 'student',
      });
    const membership = await t.run((ctx) => ctx.db.get(membershipId));

    const result = await t.action(internal.organizationInvitationEmails.sendInvitation, {
      membershipId,
      invitedAt: membership!.invitedAt,
      attempt: 1,
    });

    expect(result).toEqual({ status: 'sent', providerId: 'email_123' });
    expect(sendMock).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'TŌPTĒCH <admin@toptech.es>',
        to: 'student.delivery@gmail.com',
        subject: 'Te han invitado a Delivery Academy en TŌPTĒCH',
        html: expect.stringContaining('https://preview.toptech.test/auth/login?redirect=%2Froadmap'),
      }),
      {
        idempotencyKey: getOrganizationInvitationIdempotencyKey({
          membershipId: membershipId as Id<'organizationMemberships'>,
          invitedAt: membership!.invitedAt,
          attempt: 1,
        }),
      },
    );

    await expect(t.run((ctx) => ctx.db.get(membershipId))).resolves.toMatchObject({
      invitationEmailStatus: 'sent',
      invitationEmailAttempt: 1,
      invitationEmailProviderId: 'email_123',
    });
    const delivered = await t.run((ctx) => ctx.db.get(membershipId));
    expect(delivered?.invitationEmailClaimedAt).toBeUndefined();
    expect(delivered?.invitationEmailSentAt).toEqual(expect.any(Number));
  });
});

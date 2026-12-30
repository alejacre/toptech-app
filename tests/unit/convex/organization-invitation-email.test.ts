// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  buildOrganizationInvitationEmail,
  getOrganizationInvitationIdempotencyKey,
  getOrganizationInvitationPath,
} from '../../../convex/lib/organizationInvitationEmail';

describe('organization invitation email', () => {
  it('routes students to the roadmap and operators to the organization workspace', () => {
    expect(getOrganizationInvitationPath('student')).toBe('/auth/login?redirect=%2Froadmap');
    expect(getOrganizationInvitationPath('coordinator')).toBe('/auth/login?redirect=%2Forganizations');
    expect(getOrganizationInvitationPath('org_admin')).toBe('/auth/login?redirect=%2Forganizations');
  });

  it('uses one stable Resend idempotency key per delivery attempt', () => {
    const input = {
      membershipId: 'membership123',
      invitedAt: 1_777_777_777_777,
      attempt: 2,
    };

    expect(getOrganizationInvitationIdempotencyKey(input)).toBe(
      'organization-invitation-membership123-1777777777777-2',
    );
    expect(getOrganizationInvitationIdempotencyKey(input)).toBe(getOrganizationInvitationIdempotencyKey(input));
    expect(getOrganizationInvitationIdempotencyKey({ ...input, attempt: 3 })).not.toBe(
      getOrganizationInvitationIdempotencyKey(input),
    );
  });

  it('renders an actionable invitation without trusting the link as authorization', () => {
    const email = buildOrganizationInvitationEmail({
      organizationName: 'Example <Academy>',
      recipientEmail: 'student@example.com',
      role: 'student',
      expiresAt: Date.UTC(2026, 7, 31, 12),
      invitationUrl: 'https://www.toptech.es/auth/login?redirect=%2Froadmap',
    });

    expect(email.subject).toBe('Te han invitado a Example <Academy> en TŌPTĒCH');
    expect(email.html).toContain('Example &lt;Academy&gt;');
    expect(email.html).not.toContain('<Academy>');
    expect(email.html).toContain('https://www.toptech.es/auth/login?redirect=%2Froadmap');
    expect(email.text).toContain('Debes iniciar sesión con el mismo email');
    expect(email.text).toContain('student@example.com');
  });

  it('renders in the brand palette, with dark text on the teal button', () => {
    const { html } = buildOrganizationInvitationEmail({
      organizationName: 'Example Academy',
      recipientEmail: 'student@example.com',
      role: 'student',
      expiresAt: Date.UTC(2026, 7, 31, 12),
      invitationUrl: 'https://www.toptech.es/auth/login?redirect=%2Froadmap',
    });

    expect(html).toMatch(/background(-color)?:\s*#FBFAF8/);
    expect(html).toMatch(/font-family:\s*Aspekta, -apple-system/);
    expect(html).toMatch(
      /background(-color)?:\s*#5ABBBD;[^>]*>\s*<a [^>]*[;"\s]color:\s*#2B2D31;[^>]*>\s*Ver invitación\s*</,
    );
    expect(html).not.toMatch(/#FDF8F4|#1A1A1A|#6B7280|#E5E7EB/i);
  });
});

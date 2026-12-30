import type { OrganizationRole } from './organizationValidators';
import { emailButton, emailDocument, emailHeading, emailParagraph } from './email/document';
import { escapeHtml } from './html';

const ROLE_LABELS: Record<OrganizationRole, string> = {
  org_admin: 'administrador de la organización',
  coordinator: 'coordinador',
  student: 'alumno',
};

export type OrganizationInvitationEmailInput = {
  organizationName: string;
  recipientEmail: string;
  role: OrganizationRole;
  expiresAt: number;
  invitationUrl: string;
};

export function getOrganizationInvitationIdempotencyKey({
  membershipId,
  invitedAt,
  attempt,
}: {
  membershipId: string;
  invitedAt: number;
  attempt: number;
}): string {
  return `organization-invitation-${membershipId}-${invitedAt}-${attempt}`;
}

function formatExpiration(expiresAt: number): string {
  return new Intl.DateTimeFormat('es-ES', {
    dateStyle: 'long',
    timeZone: 'Europe/Madrid',
  }).format(new Date(expiresAt));
}

export function getOrganizationInvitationPath(
  role: OrganizationRole,
): '/auth/login?redirect=%2Froadmap' | '/auth/login?redirect=%2Forganizations' {
  return role === 'student' ? '/auth/login?redirect=%2Froadmap' : '/auth/login?redirect=%2Forganizations';
}

export function buildOrganizationInvitationEmail(input: OrganizationInvitationEmailInput): {
  subject: string;
  html: string;
  text: string;
} {
  const subjectOrganizationName = input.organizationName.replace(/\s+/g, ' ').trim();
  const roleLabel = ROLE_LABELS[input.role];
  const expiration = formatExpiration(input.expiresAt);
  const subject = `Te han invitado a ${subjectOrganizationName} en TŌPTĒCH`;

  return {
    subject,
    text: [
      `Te han invitado a unirte a ${input.organizationName} como ${roleLabel}.`,
      `La invitación caduca el ${expiration}.`,
      `Accede con ${input.recipientEmail} para aceptarla: ${input.invitationUrl}`,
      'El enlace no concede acceso por sí solo. Debes iniciar sesión con el mismo email que recibió la invitación.',
      'Si no esperabas esta invitación, puedes ignorar este mensaje.',
    ].join('\n\n'),
    html: emailDocument({
      lang: 'es',
      bodyHtml: [
        emailHeading(`Invitación a ${input.organizationName}`),
        emailParagraph(`Te han invitado a unirte como <strong>${escapeHtml(roleLabel)}</strong>.`),
        emailParagraph(
          `La invitación caduca el ${escapeHtml(expiration)}. Inicia sesión o crea tu cuenta con <strong>${escapeHtml(input.recipientEmail)}</strong>.`,
          { margin: '0 0 24px', size: 15, muted: true },
        ),
        emailButton(input.invitationUrl, 'Ver invitación'),
        emailParagraph(
          'Por seguridad, este enlace no concede acceso por sí solo. La cuenta autenticada debe usar el mismo email que recibió la invitación.',
          { margin: '24px 0 0', size: 13, muted: true },
        ),
      ].join(''),
      footerHtml: 'Si no esperabas esta invitación, puedes ignorar este mensaje.',
    }),
  };
}

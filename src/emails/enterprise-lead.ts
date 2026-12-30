import { emailDocument, emailHeading, emailParagraph } from '../../convex/lib/email/document';
import { escapeHtml } from '../../convex/lib/html';

export interface EnterpriseLead {
  companyName: string;
  contactName: string;
  email: string;
  teamSize: string;
  message?: string;
}

/** The team's notice of a new enterprise lead (internal, in Spanish). */
export function buildEnterpriseLeadEmail(lead: EnterpriseLead): { subject: string; html: string; text: string } {
  const fields: Array<[string, string]> = [
    ['Empresa', lead.companyName],
    ['Contacto', lead.contactName],
    ['Email', lead.email],
    ['Tamaño del equipo', lead.teamSize],
  ];
  const lines = fields.map(([label, value]) =>
    emailParagraph(`<strong>${label}:</strong> ${escapeHtml(value)}`, { margin: '0 0 4px', size: 14 }),
  );
  if (lead.message) lines.push(emailParagraph(escapeHtml(lead.message), { margin: '12px 0 0', size: 14, muted: true }));
  return {
    subject: `Nuevo lead de empresa: ${lead.companyName} (${lead.contactName})`,
    html: emailDocument({ lang: 'es', bodyHtml: [emailHeading('Nuevo lead de empresa'), ...lines].join('') }),
    text: [
      'Nuevo lead de empresa',
      ...fields.map(([label, value]) => `${label}: ${value}`),
      ...(lead.message ? ['', lead.message] : []),
    ].join('\n'),
  };
}

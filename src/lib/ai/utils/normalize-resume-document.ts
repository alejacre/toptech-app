import type { ResumeDocumentContent } from '../../../../convex/lib/resumeDocumentValidators';
import { RESUME_DOCUMENT_LIMITS } from '../../../../convex/lib/resumeDocumentValidators';

/**
 * Shape a raw extraction payload into a persistable document body.
 *
 * The strict extraction tool must emit every property (OpenAI strict mode has no
 * optionals), so unknown scalars arrive as "". The document stores them as
 * absent instead, and lists are trimmed, de-blanked and capped so a verbose
 * model cannot push a row past the table limits. Anything that is not the
 * expected type collapses to the empty value rather than throwing: the user
 * reviews and corrects the result in the editor, and an empty field is a
 * visible gap while a crash is a lost extraction.
 */

const L = RESUME_DOCUMENT_LIMITS;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function text(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, max);
}

function optionalText(value: unknown, max: number): string | undefined {
  const cleaned = text(value, max);
  return cleaned ? cleaned : undefined;
}

function stringList(value: unknown, maxItems: number, maxLength: number): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    const cleaned = text(item, maxLength);
    if (!cleaned || seen.has(cleaned.toLowerCase())) continue;
    seen.add(cleaned.toLowerCase());
    out.push(cleaned);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function normalizeResumeDocumentContent(input: unknown): ResumeDocumentContent {
  const raw = asRecord(input);
  const header = asRecord(raw.header);

  const experiences: ResumeDocumentContent['experiences'] = [];
  if (Array.isArray(raw.experiences)) {
    for (const item of raw.experiences.slice(0, L.experiences)) {
      const exp = asRecord(item);
      const company = text(exp.company, L.headerField);
      const role = text(exp.role, L.headerField);
      const bullets = stringList(exp.bullets, L.bulletsPerExperience, L.bullet);
      if (!company && !role && bullets.length === 0) continue;
      experiences.push({
        company,
        role,
        location: optionalText(exp.location, L.headerField),
        startDate: optionalText(exp.startDate, 40),
        endDate: optionalText(exp.endDate, 40),
        bullets,
      });
    }
  }

  const education: ResumeDocumentContent['education'] = [];
  if (Array.isArray(raw.education)) {
    for (const item of raw.education.slice(0, L.education)) {
      const edu = asRecord(item);
      const school = text(edu.school, L.headerField);
      const degree = text(edu.degree, L.headerField);
      if (!school && !degree) continue;
      education.push({
        school,
        degree,
        field: optionalText(edu.field, L.headerField),
        startDate: optionalText(edu.startDate, 40),
        endDate: optionalText(edu.endDate, 40),
      });
    }
  }

  const customSections: ResumeDocumentContent['customSections'] = [];
  if (Array.isArray(raw.customSections)) {
    for (const item of raw.customSections.slice(0, L.customSections)) {
      const section = asRecord(item);
      const title = text(section.title, L.headerField);
      const items = stringList(section.items, L.customItems, L.bullet);
      if (!title || items.length === 0) continue;
      customSections.push({ title, items });
    }
  }

  return {
    header: {
      name: optionalText(header.name, L.headerField),
      headline: optionalText(header.headline, L.headerField),
      email: optionalText(header.email, L.headerField),
      phone: optionalText(header.phone, L.headerField),
      location: optionalText(header.location, L.headerField),
      linkedin: optionalText(header.linkedin, L.headerField),
      website: optionalText(header.website, L.headerField),
    },
    summary: typeof raw.summary === 'string' ? raw.summary.trim().slice(0, L.summary) : '',
    experiences,
    education,
    skills: stringList(raw.skills, L.skills, L.listItem),
    languages: stringList(raw.languages, L.languages, L.listItem),
    certifications: stringList(raw.certifications, L.certifications, L.listItem),
    customSections,
  };
}

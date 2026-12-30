import type { ResumeCareerLevel, ResumeDocumentContent } from '../../../convex/lib/resumeDocumentValidators';
import { resumeDateRange, resumeDocumentCopy } from './document-copy';
import { resumeSectionOrder, type ResumeBodySection } from './section-order';

/**
 * A Mi CV document laid out once, in reading order, for every renderer: the
 * ATS PDF, the DOCX, the editor preview and the plain text tools read. Which
 * sections show, their order (career level), their headings (the document's
 * language), how an entry's title, dates and place read, and which blank items
 * drop are decided here, so the files and the preview cannot drift apart.
 * Renderers only choose type, spacing and where the dates sit.
 */

/** One job or degree: `Role — Company` / `Degree — Field`, its dates, and where (location / school). */
interface ResumeEntry {
  title: string;
  dates: string;
  place?: string;
  bullets: string[];
}

export type ResumeBlock = { section: ResumeBodySection; heading: string } & (
  | { kind: 'paragraph'; text: string }
  | { kind: 'entries'; entries: ResumeEntry[] }
  /** Short items on one line, `Go · SQL`. */
  | { kind: 'inline'; items: string[] }
  | { kind: 'bullets'; items: string[] }
);

export interface ResumeLayout {
  header: { name?: string; headline?: string; contact: string[] };
  /** Only sections with content; each custom section is its own block. */
  blocks: ResumeBlock[];
}

const filled = (items: string[]) => items.filter((item) => item.trim());
const titled = (main: string, detail: string | undefined) => (detail ? `${main} — ${detail}` : main);

export function resumeDocumentBlocks(
  content: ResumeDocumentContent,
  locale: string | undefined,
  careerLevel?: ResumeCareerLevel,
): ResumeLayout {
  const copy = resumeDocumentCopy(locale);
  const h = content.header;
  const contact = filled([h.email, h.phone, h.location, h.linkedin, h.website].map((field) => field ?? ''));

  const sections: Record<ResumeBodySection, () => ResumeBlock[]> = {
    summary: () =>
      content.summary.trim()
        ? [{ section: 'summary', heading: copy.summary, kind: 'paragraph', text: content.summary }]
        : [],
    experiences: () =>
      content.experiences.length === 0
        ? []
        : [
            {
              section: 'experiences',
              heading: copy.experience,
              kind: 'entries',
              entries: content.experiences.map((exp) => ({
                title: titled(exp.role, exp.company),
                dates: resumeDateRange(exp.startDate, exp.endDate, copy.present),
                place: exp.location || undefined,
                bullets: filled(exp.bullets),
              })),
            },
          ],
    education: () =>
      content.education.length === 0
        ? []
        : [
            {
              section: 'education',
              heading: copy.education,
              kind: 'entries',
              entries: content.education.map((edu) => ({
                title: titled(edu.degree, edu.field),
                dates: resumeDateRange(edu.startDate, edu.endDate, ''),
                place: edu.school || undefined,
                bullets: [],
              })),
            },
          ],
    skills: () => inline('skills', copy.skills, content.skills),
    languages: () => inline('languages', copy.languages, content.languages),
    certifications: () => {
      const items = filled(content.certifications);
      return items.length ? [{ section: 'certifications', heading: copy.certifications, kind: 'bullets', items }] : [];
    },
    customSections: () =>
      content.customSections.flatMap((custom): ResumeBlock[] => {
        const items = filled(custom.items);
        return items.length ? [{ section: 'customSections', heading: custom.title, kind: 'bullets', items }] : [];
      }),
  };

  return {
    header: { name: h.name || undefined, headline: h.headline || undefined, contact },
    blocks: resumeSectionOrder(careerLevel).flatMap((section) => sections[section]()),
  };
}

function inline(section: ResumeBodySection, heading: string, items: string[]): ResumeBlock[] {
  const kept = filled(items);
  return kept.length ? [{ section, heading, kind: 'inline', items: kept }] : [];
}

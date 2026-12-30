import type { Doc } from '../../../convex/_generated/dataModel';
import type { ResumeDocumentContent } from '../../../convex/lib/resumeDocumentValidators';

type LegacyResume = Pick<
  Doc<'generatedResumes'>,
  | 'sections'
  | 'personalInfo'
  | 'experiences'
  | 'education'
  | 'skills'
  | 'extras'
  | 'generatedSummary'
  | 'improvedBullets'
  | 'atsKeywords'
>;

const SUMMARY_SECTION = /resumen|summary|perfil|profil|profilo|about|sobre m[ií]|à propos/i;
const EXPERIENCE_SECTION = /experien|expérience|esperienza|employment|work history|trayectoria|laboral/i;
const EDUCATION_SECTION = /formaci|educaci|education|études|istruzione|academic|acad[eé]mic/i;
const SKILLS_SECTION = /skills|aptitud|habilidad|compet[eé]n|tecnolog|technolog|herramient|tools|stack/i;
const LANGUAGE_SECTION = /idioma|language|langue|lingu/i;
const CERTIFICATION_SECTION = /certific/i;

function splitLines(text: string): string[] {
  return text
    .split(/\r?\n+/)
    .map((line) => line.replace(/^[\s•·\-*–—]+/, '').trim())
    .filter(Boolean);
}

function splitList(text: string): string[] {
  const lines = splitLines(text);
  // A one-line skills section is usually comma or pipe separated.
  const parts = lines.length <= 1 ? text.split(/[,;|•·]+/) : lines;
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** `Puesto — Empresa (2020 - 2022)`, `Título | Centro (2014)`: a heading, never a sentence. */
// Groups: 1 left (role / degree), 2 right (company / school), 3 dates in parentheses.
const ENTRY_HEADING = /^([^—–|]{2,80}?)\s*(?:—|–|\||\s-\s)\s*([^—–|(]{2,80}?)\s*(?:\(([^)]{4,40})\))?\s*$/u;
const LEGAL_SUFFIX_END =
  /\b(?:S\.?\s?L\.?U?|S\.?\s?A\.?U?|S\.?\s?Coop|Inc|Ltd|Co|LLC|B\.?V|N\.?V|GmbH|S\.?r\.?l|S\.?p\.?A)\.$/iu;
// Groups: 1 start, 2 end.
const DATE_RANGE = /^([^-–—]+?)\s*(?:[-–—]\s*(.+))?$/u;

interface ParsedEntry {
  left: string;
  right: string;
  startDate?: string;
  endDate?: string;
  bullets: string[];
}

function parseDates(raw: string | undefined): { startDate?: string; endDate?: string } {
  if (!raw) return {};
  const match = raw.trim().match(DATE_RANGE);
  if (!match) return {};
  const startDate = match[1]?.trim() || undefined;
  const endDate = match[2]?.trim() || undefined;
  return { startDate, ...(endDate && { endDate }) };
}

/**
 * Split a free-text section into entries: a heading line (`Puesto — Empresa`,
 * optionally with dates in parentheses) opens an entry, the lines after it are
 * its bullets. Lines before the first heading, and sections with no heading at
 * all, are returned as `loose` so nothing the model wrote is dropped.
 */
function parseEntries(text: string): { entries: ParsedEntry[]; loose: string[] } {
  const entries: ParsedEntry[] = [];
  const loose: string[] = [];
  for (const line of splitLines(text)) {
    // A sentence is never a heading, but `Empresa S.L.` ends with a legal suffix, not a sentence.
    const endsSentence = /[.!?]$/u.test(line) && !LEGAL_SUFFIX_END.test(line);
    const match = endsSentence ? null : line.match(ENTRY_HEADING);
    if (match) {
      entries.push({
        left: match[1].trim(),
        right: match[2].trim(),
        ...parseDates(match[3]),
        bullets: [],
      });
    } else if (entries.length > 0) {
      entries[entries.length - 1].bullets.push(line);
    } else {
      loose.push(line);
    }
  }
  return { entries, loose };
}

/**
 * Map a legacy `generatedResumes` row onto the document shape. Rows written by
 * the first builder already carry structured fields; rows from the roast-driven
 * builder only carry free-text sections whose names the model chose, so those
 * are routed by heuristics (summary, skills, languages, certifications) and
 * experience / education are parsed into entries when their lines have the
 * `Puesto — Empresa` heading shape, so the ATS exports get real sections and
 * roast tips about chronology have entries to land on. The rest is kept
 * verbatim as custom sections. Nothing is invented and nothing is dropped; the
 * user reviews the result in the editor.
 */
export function importGeneratedResume(legacy: LegacyResume): ResumeDocumentContent {
  const content: ResumeDocumentContent = {
    header: {
      name: legacy.personalInfo?.name,
      email: legacy.personalInfo?.email,
      phone: legacy.personalInfo?.phone,
      location: legacy.personalInfo?.location,
      linkedin: legacy.personalInfo?.linkedin,
      headline: legacy.extras?.targetRole,
    },
    summary: legacy.generatedSummary ?? '',
    experiences: (legacy.experiences ?? []).map((exp, i) => ({
      company: exp.company,
      role: exp.role,
      startDate: exp.startDate,
      endDate: exp.endDate,
      // Improved bullets, when the old builder produced them, replace the originals one-for-one.
      bullets: legacy.improvedBullets?.[i]?.length ? legacy.improvedBullets[i] : exp.bullets,
    })),
    education: (legacy.education ?? []).map((edu) => ({
      school: edu.school,
      degree: edu.degree,
      field: edu.field,
      startDate: edu.startDate,
      endDate: edu.endDate,
    })),
    skills: legacy.skills ?? [],
    languages: legacy.extras?.languages ?? [],
    certifications: legacy.extras?.certifications ?? [],
    customSections: [],
  };

  for (const section of legacy.sections ?? []) {
    const text = section.improvedText.trim();
    if (!text) continue;
    const name = section.sectionName.trim();
    if (!content.summary && SUMMARY_SECTION.test(name)) {
      content.summary = text;
    } else if (content.skills.length === 0 && SKILLS_SECTION.test(name)) {
      content.skills = splitList(text);
    } else if (content.languages.length === 0 && LANGUAGE_SECTION.test(name)) {
      content.languages = splitList(text);
    } else if (content.certifications.length === 0 && CERTIFICATION_SECTION.test(name)) {
      content.certifications = splitLines(text);
    } else if (content.experiences.length === 0 && EXPERIENCE_SECTION.test(name)) {
      const { entries, loose } = parseEntries(text);
      content.experiences = entries.map((entry) => ({
        role: entry.left,
        company: entry.right,
        startDate: entry.startDate,
        endDate: entry.endDate,
        bullets: entry.bullets,
      }));
      if (loose.length > 0 || entries.length === 0) {
        content.customSections.push({ title: name, items: entries.length === 0 ? splitLines(text) : loose });
      }
    } else if (content.education.length === 0 && EDUCATION_SECTION.test(name)) {
      const { entries, loose } = parseEntries(text);
      content.education = entries.map((entry) => ({
        degree: entry.left,
        school: entry.right,
        startDate: entry.startDate,
        // A single year in parentheses is the graduation year.
        endDate: entry.endDate ?? (entry.startDate && !entry.endDate ? entry.startDate : undefined),
      }));
      const extra = [...loose, ...entries.flatMap((entry) => entry.bullets)];
      if (extra.length > 0 || entries.length === 0) {
        content.customSections.push({ title: name, items: entries.length === 0 ? splitLines(text) : extra });
      }
    } else {
      content.customSections.push({ title: name, items: splitLines(text) });
    }
  }

  if (legacy.extras?.other?.trim()) {
    content.customSections.push({ title: 'Other', items: splitLines(legacy.extras.other) });
  }
  // ATS keywords are the only source of skills for a section-only row.
  if (content.skills.length === 0 && legacy.atsKeywords.length > 0) content.skills = [...legacy.atsKeywords];

  return content;
}

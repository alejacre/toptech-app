import { RESUME_DOCUMENT_LIMITS, type ResumeDocumentContent } from '../../../convex/lib/resumeDocumentValidators';

/**
 * The text fields an AI assist may target, addressed by the same dot paths the
 * edited-path marks use. Deliberately a closed list: the server resolves the
 * current text from the stored document by path, so an unsupported or
 * malformed path must fail here rather than read an arbitrary property.
 */
export const ASSIST_TARGET_PATTERN =
  /^(summary|header\.headline|experiences\.\d+\.bullets(\.\d+)?|skills\.\d+|languages\.\d+|certifications\.\d+|customSections\.\d+\.items(\.\d+)?)$/;

/**
 * A whole bullet or item list (`experiences.0.bullets`): rewritten in one
 * assist, read and written as one entry per line. The guided interview uses
 * it to turn the person's notes for a role into achievements at once.
 */
const LIST_TARGET_PATTERN = /^(experiences\.\d+\.bullets|customSections\.\d+\.items)$/;

export function isAssistTarget(path: string): boolean {
  return ASSIST_TARGET_PATTERN.test(path);
}

export function isListTarget(path: string): boolean {
  return LIST_TARGET_PATTERN.test(path);
}

/** Lines of a list-target text, without bullet marks or blanks, capped at the list limit. */
export function splitListText(text: string, max: number = RESUME_DOCUMENT_LIMITS.bulletsPerExperience): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-•*·–]\s*)?/, '').trim())
    .filter(Boolean)
    .slice(0, max);
}

function joinList(items: string[]): string {
  return items
    .map((item) => item.trim())
    .filter(Boolean)
    .join('\n');
}

/** Current text at `path`, or null when the path is unsupported or out of range. */
export function getTextAtPath(content: ResumeDocumentContent, path: string): string | null {
  if (!isAssistTarget(path)) return null;
  const parts = path.split('.');
  switch (parts[0]) {
    case 'summary':
      return content.summary;
    case 'header':
      return content.header.headline ?? '';
    case 'experiences': {
      const bullets = content.experiences[Number(parts[1])]?.bullets;
      if (!bullets) return null;
      return parts.length === 3 ? joinList(bullets) : (bullets[Number(parts[3])] ?? null);
    }
    case 'skills':
    case 'languages':
    case 'certifications':
      return content[parts[0]][Number(parts[1])] ?? null;
    case 'customSections': {
      const items = content.customSections[Number(parts[1])]?.items;
      if (!items) return null;
      return parts.length === 3 ? joinList(items) : (items[Number(parts[3])] ?? null);
    }
    default:
      return null;
  }
}

/** Copy of `content` with `text` written at `path`; null when the path cannot be written. */
export function setTextAtPath(
  content: ResumeDocumentContent,
  path: string,
  text: string,
): ResumeDocumentContent | null {
  if (getTextAtPath(content, path) === null) return null;
  const parts = path.split('.');
  const replaceAt = <T>(list: T[], index: number, value: T): T[] => list.map((item, i) => (i === index ? value : item));
  switch (parts[0]) {
    case 'summary':
      return { ...content, summary: text };
    case 'header':
      return { ...content, header: { ...content.header, headline: text || undefined } };
    case 'experiences': {
      const i = Number(parts[1]);
      const bullets =
        parts.length === 3 ? splitListText(text) : replaceAt(content.experiences[i].bullets, Number(parts[3]), text);
      return { ...content, experiences: replaceAt(content.experiences, i, { ...content.experiences[i], bullets }) };
    }
    case 'skills':
    case 'languages':
    case 'certifications':
      return { ...content, [parts[0]]: replaceAt(content[parts[0]], Number(parts[1]), text) };
    case 'customSections': {
      const i = Number(parts[1]);
      const items =
        parts.length === 3
          ? splitListText(text, RESUME_DOCUMENT_LIMITS.customItems)
          : replaceAt(content.customSections[i].items, Number(parts[3]), text);
      return {
        ...content,
        customSections: replaceAt(content.customSections, i, { ...content.customSections[i], items }),
      };
    }
    default:
      return null;
  }
}

/** The top-level section a path belongs to (`experiences.0.bullets.1` → `experiences`). */
export function sectionOfPath(path: string): keyof ResumeDocumentContent {
  return path.split('.')[0] as keyof ResumeDocumentContent;
}

/** Lists a new item can be appended to: an experience's bullets or a flat list. */
export const APPENDABLE_LISTS = ['bullets', 'skills', 'languages', 'certifications'] as const;
export type AppendableList = (typeof APPENDABLE_LISTS)[number];

export type AppendResult =
  { added: true; content: ResumeDocumentContent; path: string } | { added: false; path: string };

/** Comparison key for duplicates: Unicode-normalised, spaces collapsed, case-insensitive. */
function itemKey(text: string): string {
  return text.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}

/**
 * Copy of `content` with `text` appended to `list`, and the dot path of the new
 * item. Bullets go to the experience at `experienceIndex`. An item that already
 * exists (same text, ignoring case, spacing and Unicode form) is not appended; its
 * path is returned instead. Null when that experience does not exist.
 */
export function appendItem(
  content: ResumeDocumentContent,
  list: AppendableList,
  text: string,
  experienceIndex = -1,
): AppendResult | null {
  const isBullets = list === 'bullets';
  const items = isBullets ? content.experiences[experienceIndex]?.bullets : content[list];
  if (!items) return null;
  const pathAt = (i: number) => (isBullets ? `experiences.${experienceIndex}.bullets.${i}` : `${list}.${i}`);
  const key = itemKey(text);
  const existing = items.findIndex((item) => itemKey(item) === key);
  if (existing >= 0) return { added: false, path: pathAt(existing) };
  const next = [...items, text];
  return {
    added: true,
    path: pathAt(items.length),
    content: isBullets
      ? {
          ...content,
          experiences: content.experiences.map((exp, i) => (i === experienceIndex ? { ...exp, bullets: next } : exp)),
        }
      : { ...content, [list]: next },
  };
}

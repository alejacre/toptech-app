import { RESUME_DOCUMENT_LIMITS } from '../../../convex/lib/resumeDocumentValidators';

export interface ExperienceNotes {
  /** "What did you do on a normal day?" */
  doing: string;
  /** "What are you proudest of?" */
  proud: string;
  /** "Can you measure it?" (optional) */
  metric: string;
}

const MIN_DUTY_LENGTH = 6;

/** Cut a long fragment at the last word boundary under the bullet cap the server enforces. */
function capped(text: string): string {
  const max = RESUME_DOCUMENT_LIMITS.bullet;
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).trim()}…`;
}

function sentence(text: string): string {
  const clean = text
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[.;,]+$/, '');
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

/**
 * The guided interview's answers for one role, as bullets in the person's own
 * words: the proudest achievement first (with its figure), then each duty. No
 * rewording happens here; the AI assist rewrites these lines afterwards, and
 * because they are now in the document its grounding gate accepts their facts.
 */
export function notesToBullets(notes: ExperienceNotes): string[] {
  const bullets: string[] = [];
  if (notes.proud.trim()) {
    const metric = notes.metric.trim().replace(/^[(]|[)]$/g, '');
    bullets.push(metric ? `${sentence(notes.proud)} (${metric})` : sentence(notes.proud));
  }
  const duties = notes.doing
    .split(/\n|;|\.\s|,\s*y\s+|,\s*and\s+|,\s*et\s+|,\s*e\s+/i)
    .map((part) => sentence(part.replace(/^(y|e|and|et)\s+/i, '')))
    .filter((part) => part.length >= MIN_DUTY_LENGTH);
  bullets.push(...duties);
  return bullets.map(capped).slice(0, RESUME_DOCUMENT_LIMITS.bulletsPerExperience);
}

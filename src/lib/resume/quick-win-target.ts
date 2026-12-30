import type { ResumeDocumentContent } from '../../../convex/lib/resumeDocumentValidators';
import { getTextAtPath } from './document-paths';

export interface RoastQuickWin {
  title?: string;
  action: string;
  before?: string;
  after: string;
  impact: string;
}

/** A field an assist can target, with the words to show for it. */
export interface QuickWinTargetOption {
  path: string;
  section: 'summary' | 'header' | 'experiences' | 'skills' | 'languages' | 'certifications' | 'custom';
  /** 0-based index of the experience / custom section this field belongs to, if any. */
  group?: number;
  /** Item index inside its list, if any. */
  item?: number;
  /** Current text, for the option label. */
  text: string;
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Every assist-able path in the document, in reading order. The summary and the
 * headline are listed even when empty: a proposal is how they get written.
 */
export function quickWinTargetOptions(content: ResumeDocumentContent): QuickWinTargetOption[] {
  const options: QuickWinTargetOption[] = [];
  const push = (path: string, section: QuickWinTargetOption['section'], group?: number, item?: number) => {
    const text = getTextAtPath(content, path);
    if (text === null) return;
    options.push({ path, section, group, item, text });
  };
  push('summary', 'summary');
  push('header.headline', 'header');
  content.experiences.forEach((exp, i) =>
    exp.bullets.forEach((_, j) => push(`experiences.${i}.bullets.${j}`, 'experiences', i, j)),
  );
  content.skills.forEach((_, i) => push(`skills.${i}`, 'skills', undefined, i));
  content.languages.forEach((_, i) => push(`languages.${i}`, 'languages', undefined, i));
  content.certifications.forEach((_, i) => push(`certifications.${i}`, 'certifications', undefined, i));
  content.customSections.forEach((s, i) =>
    s.items.forEach((_, j) => push(`customSections.${i}.items.${j}`, 'custom', i, j)),
  );
  return options;
}

/** The field whose text contains the win's `before` (or vice versa), else null. */
export function matchQuickWinByText(content: ResumeDocumentContent, win: RoastQuickWin): string | null {
  const needle = win.before ? normalize(win.before) : '';
  if (needle.length < 12) return null;
  for (const option of quickWinTargetOptions(content)) {
    const hay = normalize(option.text);
    if (!hay) continue;
    if (hay.includes(needle) || needle.includes(hay)) return option.path;
  }
  return null;
}

/**
 * Section a win talks about, read from its own words. Roast quick wins usually
 * carry no `before` (the tool marks it optional and the model rarely fills it),
 * so the words of the advice are the only hint. Order matters: a win about the
 * "objetivo" of an experience is still about the summary.
 */
const SECTION_HINTS: Array<[QuickWinTargetOption['section'], RegExp]> = [
  ['summary', /\b(resumen|objetivo|perfil|extracto|summary|objective|profile|résumé|profil|profilo|obiettivo)\b/i],
  ['header', /\b(titular|headline|título profesional|intitulé|titolo)\b/i],
  ['certifications', /certific/i],
  ['languages', /\b(idioma|language|langue|lingu)/i],
  [
    'skills',
    /\b(habilidad|aptitud|compet[eé]n|skills?|tecnolog|technolog|herramient|tools?|stack|keywords?|palabras clave)\b/i,
  ],
  // "fecha de nacimiento" is not chronology: dates alone do not point here.
  [
    'experiences',
    /\b(experiencia|experience|expérience|esperienza|cronolog|chronolog|per[ií]odo|puesto|role|logros?|achievements?|bullets?|responsabilidad|responsibilit)/i,
  ],
];

export function guessQuickWinSection(win: RoastQuickWin): QuickWinTargetOption['section'] | null {
  const text = `${win.title ?? ''} ${win.action} ${win.after}`;
  for (const [section, pattern] of SECTION_HINTS) {
    if (pattern.test(text)) return section;
  }
  return null;
}

export type QuickWinKind = 'rewrite' | 'task';

const REWRITE_VERBS =
  /\b(reescr[ií]b|redact|cuantific|a[ñn]ad|incluy|especific|destac|conviert|sustituy|reformul|amplí|ampli|concret|rewrite|reword|quantif|add\b|include|specify|highlight|replace|rephrase|réécri|quantifi|ajout|riscriv|quantific|aggiung)/i;
const TASK_VERBS =
  /\b(elimin|quit|borr|suprim|remove|delete|supprim|rimuov|reorden|reorder|ordena|orden cronol|cronolog|chronolog|verific|comprueb|revis|check|acort|reduc|una p[áa]gina|one page|formato|format|fuente|font|tipograf|foto|photo|dise[ñn]o|layout|maquet|column|ats\b)/i;

/**
 * A roast quick win is either a rewrite of one field (the AI can propose text)
 * or a task the user does by hand in the editor (delete the age, fix the
 * chronology, reorder, check a fact). Rewrite verbs win over task verbs: "revisa
 * el resumen y reescríbelo" is a rewrite. With neither, advice that points at a
 * section is a rewrite and advice that points nowhere is a task.
 */
export function classifyQuickWin(win: RoastQuickWin): QuickWinKind {
  const text = `${win.title ?? ''} ${win.action} ${win.after}`;
  if (REWRITE_VERBS.test(text)) return 'rewrite';
  if (TASK_VERBS.test(text)) return 'task';
  return guessQuickWinSection(win) ? 'rewrite' : 'task';
}

/**
 * Best default target for a rewrite: exact text match first, then the first
 * field of the section its words point at. No guess when the section is absent
 * from the document (a chronology tip cannot land on the summary): the user
 * picks the field, or the win is a task.
 */
export function suggestQuickWinTarget(content: ResumeDocumentContent, win: RoastQuickWin): string | null {
  const byText = matchQuickWinByText(content, win);
  if (byText) return byText;
  const section = guessQuickWinSection(win);
  if (!section) return null;
  return quickWinTargetOptions(content).find((o) => o.section === section)?.path ?? null;
}

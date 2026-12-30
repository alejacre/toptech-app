import { foldText } from '../../utils/fold-text';
import { storedUserText } from './stored-message';
import { extractResumeAssistSource } from '../prompts/resume-assist-prompts';
import { RESUME_QUESTIONS_MAX } from '../prompts/resume-questions-tool';
import { createSourceClaimChecker } from './source-claim-grounding';
import { unescapePromptMarkup } from './sanitize';

export interface ResumeQuestion {
  question: string;
  why: string;
  /** A ready answer found in the person's material or CV, to confirm; empty otherwise. */
  suggestion: string;
  /** Title of the material document the suggestion came from; empty when from the CV or none. */
  source: string;
}

export interface ResumeQuestionsOutput {
  questions: ResumeQuestion[];
}

/**
 * Questions a recruiter may not ask (and a CV must not answer), as whole words
 * or phrases so "agents", "healthcare clients" or "children per class" pass.
 */
const PROTECTED_TOPIC = new RegExp(
  `(?<![\\p{L}])(${[
    'edad',
    'cuántos años tienes',
    'fecha de nacimiento',
    'nacionalidad',
    'estado civil',
    'casad[oa]',
    'tienes hij[oa]s',
    'embarazad[oa]',
    'religión',
    'tu salud',
    'estado de salud',
    'discapacidad',
    'age',
    'how old',
    'date of birth',
    'nationality',
    'marital status',
    'married',
    'do you have (any )?children',
    'pregnan(t|cy)',
    'religion',
    'your health',
    'disability',
    'âge',
    'date de naissance',
    'nationalité',
    'situation familiale',
    'marié[e]?',
    'avez-vous des enfants',
    'enceinte',
    'votre santé',
    'handicap',
    'età',
    'quanti anni hai',
    'data di nascita',
    'nazionalità',
    'stato civile',
    'sposat[oa]',
    'hai figli',
    'incinta',
    'la tua salute',
    'disabilità',
  ].join('|')})(?![\\p{L}])`,
  'iu',
);

const MAX = { question: 200, why: 200, suggestion: 200 } as const;

function clean(value: unknown, max: number): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

function words(text: string): string[] {
  return foldText(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3 || /\d/.test(w));
}

/** The material document that holds most of the suggestion's words, if any. */
function sourceOf(suggestion: string, material: Array<{ title: string; text: string }>): string {
  const wanted = words(suggestion);
  let best = { title: '', hits: 0 };
  for (const item of material) {
    const have = new Set(words(item.text));
    const hits = wanted.filter((w) => have.has(w)).length;
    if (hits > best.hits) best = { title: item.title, hits };
  }
  return best.hits >= Math.ceil(wanted.length / 2) ? best.title : '';
}

function materialOf(userMessage: string): Array<{ title: string; text: string }> {
  const text = storedUserText(userMessage);
  const found = text.match(/<material>\n([\s\S]*?)\n<\/material>/);
  if (!found) return [];
  try {
    const parsed = JSON.parse(unescapePromptMarkup(found[1])) as unknown;
    return Array.isArray(parsed) ? (parsed as Array<{ title: string; text: string }>) : [];
  } catch {
    return [];
  }
}

/**
 * Gate for the questions job: at most three short questions, never about
 * protected data; a suggested answer survives only when the CV or the
 * person's material supports it (an invented "likely answer" is still an
 * invented fact), otherwise the question stays with no suggestion.
 */
export function validateResumeQuestionsOutput(
  input: Record<string, unknown>,
  userMessage: string,
): ResumeQuestionsOutput {
  const source = extractResumeAssistSource(userMessage);
  const supported = source ? createSourceClaimChecker(source.sourceText) : null;
  const material = materialOf(userMessage);
  const raw = Array.isArray(input.questions) ? input.questions : [];
  const questions: ResumeQuestion[] = [];
  const seen = new Set<string>();
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const record = entry as Record<string, unknown>;
    const question = clean(record.question, MAX.question);
    if (question.length < 5 || PROTECTED_TOPIC.test(question) || seen.has(question.toLowerCase())) continue;
    seen.add(question.toLowerCase());
    let suggestion = clean(record.suggestion, MAX.suggestion);
    if (suggestion && (!supported || supported(suggestion) !== null || !source?.sourceText.trim())) suggestion = '';
    questions.push({
      question,
      why: clean(record.why, MAX.why),
      suggestion,
      source: suggestion ? sourceOf(suggestion, material) : '',
    });
    if (questions.length >= RESUME_QUESTIONS_MAX) break;
  }
  return { questions };
}

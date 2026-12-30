import { checkResumeAssistProposal } from './resume-output-invariants';
import { extractResumeAssistSource } from '../prompts/resume-assist-prompts';
import { RESUME_ASSIST_MAX_PROPOSALS } from '../prompts/resume-assist-tool';
import { isListTarget, splitListText } from '../../resume/document-paths';
import { unescapePromptMarkup } from './sanitize';

interface ResumeAssistProposal {
  text: string;
  rationale: string;
}

export interface ResumeAssistOutput {
  proposals: ResumeAssistProposal[];
}

export class ResumeAssistRejectedError extends Error {
  constructor(readonly reasons: string[]) {
    super(`Every proposal failed the grounding gate: ${reasons.join('; ')}`);
    this.name = 'ResumeAssistRejectedError';
  }
}

/**
 * Per-proposal veracity gate. A proposal that fails an invariant is dropped and
 * never shown (so it is never accepted and never presented as verified); the
 * assist only fails, and re-asks the model, when nothing survives. The
 * proposal that merely repeats the current text is dropped too: paying an
 * assist for no change is the silent substitution the old builder did.
 */
export function validateResumeAssistOutput(
  input: Record<string, unknown>,
  userMessage: string,
  referenceDate: Date = new Date(),
): ResumeAssistOutput {
  const source = extractResumeAssistSource(userMessage);
  // A whole-list target keeps its lines; each line is a claim of its own.
  const asList = source?.target ? isListTarget(source.target) : false;
  const normalize = (value: string) => (asList ? splitListText(value).join('\n') : value.replace(/\s+/g, ' ').trim());
  const rawProposals = Array.isArray(input.proposals) ? input.proposals : [];
  const kept: ResumeAssistProposal[] = [];
  const reasons: string[] = [];
  const seen = new Set<string>();

  for (const raw of rawProposals) {
    if (!raw || typeof raw !== 'object') continue;
    const record = raw as Record<string, unknown>;
    const text = typeof record.text === 'string' ? normalize(unescapePromptMarkup(record.text)) : '';
    const rationale =
      typeof record.rationale === 'string' ? unescapePromptMarkup(record.rationale).trim().slice(0, 300) : '';
    if (!text) {
      reasons.push('empty-content');
      continue;
    }
    // A list must come back as a list: one paragraph would replace every achievement with one.
    const currentLines = asList && source ? splitListText(source.currentText).length : 0;
    if (asList && currentLines >= 2 && text.split('\n').length < Math.min(2, currentLines)) {
      reasons.push('list-collapsed');
      continue;
    }
    const key = text.toLowerCase();
    if (seen.has(key) || (source && key === normalize(source.currentText).toLowerCase())) {
      reasons.push('no-change');
      continue;
    }
    const options = { referenceDate, sourceText: source?.sourceText ?? null };
    const violations = (asList ? text.split('\n') : [text]).flatMap((line) => checkResumeAssistProposal(line, options));
    if (violations.length > 0) {
      reasons.push(...violations.map((v) => v.id));
      continue;
    }
    seen.add(key);
    kept.push({ text, rationale });
    if (kept.length >= RESUME_ASSIST_MAX_PROPOSALS) break;
  }

  if (kept.length === 0) throw new ResumeAssistRejectedError(reasons.length ? [...new Set(reasons)] : ['no proposals']);
  return { proposals: kept };
}

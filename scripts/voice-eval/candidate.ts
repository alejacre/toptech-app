import { PROMPT_LANGUAGE_NAME } from '../../src/lib/utils/locale';
import { CANDIDATE_MODEL, outputText, responsesCall, textUsd } from './openai';
import { SCENARIOS, type RunSpec } from './scenarios';

export interface Exchange {
  interviewer: string;
  candidate?: string;
}

/** Produces the next spoken answer of the simulated candidate. */
export async function candidateAnswer(
  spec: RunSpec,
  history: Exchange[],
  turn: number,
): Promise<{ text: string; usd: number }> {
  const scenario = SCENARIOS[spec.scenario];
  const c = spec.config;
  const lang = PROMPT_LANGUAGE_NAME[spec.answerLanguage];
  const directive = scenario.directive(turn);
  const instructions = `You are role-playing a job candidate in a live VOICE interview with ${c.companyName} for the role "${c.role}"${c.seniority ? ` (${c.seniority} level)` : ''}. Your words are converted to speech, so write exactly what you say out loud: no stage directions, no markdown, no lists, no emojis.

Persona: ${scenario.persona}
${
  c.cvText
    ? `This is YOUR CV; it is your real background (follow the persona if it says to contradict it):\n${c.cvText}`
    : 'Invent a plausible, specific and consistent background for this role (name, past companies, projects); stay consistent with your previous answers.'
}

Speak ${lang}${spec.answerLanguage !== c.language ? ` ONLY, even though the interview is in ${PROMPT_LANGUAGE_NAME[c.language]} and even if the interviewer asks you to switch` : ''}.
Length: normally 50 to 80 words (about 20 to 30 seconds of speech), in one paragraph. Shorter when the persona or instruction calls for it. Never more than 90 words.
Respond only to what the interviewer just said. If the interviewer is saying goodbye or closing, reply with one short thank-you sentence.`;

  const transcript = history
    .map((h) => `INTERVIEWER: ${h.interviewer}${h.candidate ? `\nYOU: ${h.candidate}` : ''}`)
    .join('\n');
  const input = `${transcript}\n\n${directive ? `Instruction for this answer: ${directive}\n\n` : ''}Write what you say now.`;

  const resp = await responsesCall({
    model: CANDIDATE_MODEL,
    instructions,
    input,
    reasoning: { effort: 'low' },
    max_output_tokens: 1200,
  });
  const text = outputText(resp)
    .trim()
    .replace(/^YOU:\s*/i, '');
  return { text, usd: textUsd(resp.usage ?? {}) };
}

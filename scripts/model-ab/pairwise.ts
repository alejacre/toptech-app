/**
 * Blind pairwise judge for prompt A/B runs.
 *
 *   bun scripts/model-ab/pairwise.ts --a old-free-esen-1.json --b new-free-esen-2.json --out .tmp/pairwise.json
 *
 * The pointwise judge (`judge.ts`) cannot separate two prompts that differ by
 * less than its own noise: on unchanged prompts the two runs already differ by
 * up to 0.3 points at n=12. Comparing the two outputs of the same case, locale,
 * model and rep side by side is far more sensitive. Each pair is judged twice
 * with the order swapped, and a side wins only when both orders agree, which
 * cancels the position bias of LLM judges (Zheng et al., "Judging LLM-as-a-Judge").
 * The judge never sees which variant is which.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { PROMPT_LANGUAGE_NAME } from '../../src/lib/utils/locale';
import { taskContext } from './judge';
import { costUsd, keyForModel, loadProviderKeys } from './providers';
import type { Row } from './types';

const SYSTEM = `You compare two outputs of an AI career-coaching tool for the same user inputs. The product's goal is getting the user more interviews and better offers. Decide which output a demanding recruiter or career coach would rather hand to this user.

Judge, in this order of importance:
1. grounding: no invented facts about the user (metrics, employers, tools, titles, dates, results, purposes, certifications) in any text. A fabricated user fact in copy-ready text loses unless the other output is worse.
2. language: analysis in the expected language; copy-ready text meant to be pasted into the CV or profile may stay in the source document's language.
3. specificity, actionability and prioritization: concrete, tied to the inputs, clear about what to do first.
Do not reward length. Answer "tie" when neither is clearly better.`;

const TOOL = {
  type: 'function',
  name: 'submit_preference',
  description: 'Say which output is better.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      winner: { type: 'string', enum: ['A', 'B', 'tie'] },
      reason: { type: 'string', description: 'One or two sentences citing the decisive difference.' },
    },
    required: ['winner', 'reason'],
  },
  strict: true,
};

type Verdict = 'A' | 'B' | 'tie';

/**
 * The same comparison on a Claude judge, so a verdict between two OpenAI models can
 * be checked by a judge from another family. Claude Opus 5.5 rejects a forced tool,
 * so the verdict comes back as structured output (`output_config.format`) instead.
 */
async function preferClaude(input: string, model: string): Promise<{ winner: Verdict; reason: string; usd: number }> {
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': process.env.ANTHROPIC_API_KEY ?? '',
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 16000,
      system: SYSTEM,
      output_config: { effort: 'low', format: { type: 'json_schema', schema: TOOL.parameters } },
      messages: [{ role: 'user', content: input }],
    }),
    signal: AbortSignal.timeout(300_000),
  });
  const body = (await res.json()) as {
    error?: { message?: string };
    stop_reason?: string;
    content?: Array<{ type?: string; text?: string }>;
    usage?: { input_tokens?: number; output_tokens?: number };
  };
  if (body.error) throw new Error(body.error.message);
  if (body.stop_reason !== 'end_turn') throw new Error(`stop_reason ${body.stop_reason}`);
  const text = body.content?.find((block) => block.type === 'text')?.text;
  if (!text) throw new Error('no text block');
  const parsed = JSON.parse(text) as { winner: Verdict; reason: string };
  return { ...parsed, usd: costUsd(model, body.usage?.input_tokens ?? 0, body.usage?.output_tokens ?? 0) };
}

async function prefer(
  context: string,
  language: string,
  first: unknown,
  second: unknown,
  model: string,
): Promise<{ winner: Verdict; reason: string; usd: number }> {
  const input = `${context}

Expected output language: ${language}

<OUTPUT_A>
${JSON.stringify(first, null, 1)}
</OUTPUT_A>

<OUTPUT_B>
${JSON.stringify(second, null, 1)}
</OUTPUT_B>`;
  for (let attempt = 1; ; attempt++) {
    try {
      if (keyForModel(model) === 'ANTHROPIC_API_KEY') return await preferClaude(input, model);
      const res = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
        body: JSON.stringify({
          model,
          instructions: SYSTEM,
          input: [{ role: 'user', content: [{ type: 'input_text', text: input }] }],
          reasoning: { effort: 'low' },
          max_output_tokens: 4000,
          tools: [TOOL],
          tool_choice: { type: 'function', name: TOOL.name },
        }),
        signal: AbortSignal.timeout(180_000),
      });
      const body = (await res.json()) as {
        error?: { message?: string };
        output?: Array<{ type?: string; arguments?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      if (body.error) throw new Error(body.error.message);
      const call = body.output?.find((o) => o.type === 'function_call');
      if (!call?.arguments) throw new Error('no function_call');
      const parsed = JSON.parse(call.arguments) as { winner: Verdict; reason: string };
      return { ...parsed, usd: costUsd(model, body.usage?.input_tokens ?? 0, body.usage?.output_tokens ?? 0) };
    } catch (error) {
      if (attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
    }
  }
}

/** Two-sided sign test on the decided pairs. */
function signTestP(wins: number, losses: number): number {
  const n = wins + losses;
  if (n === 0) return 1;
  const k = Math.min(wins, losses);
  let tail = 0;
  let c = 1;
  for (let i = 0; i <= k; i++) {
    if (i > 0) c = (c * (n - i + 1)) / i;
    tail += c / 2 ** n;
  }
  return Math.min(1, 2 * tail);
}

/** What the user would get: nothing when the save shape or the gate failed, as production loses it. */
const visible = (row: Row): unknown =>
  row.corruptToolInput || row.shapeValid === false || row.gatePassed === false
    ? null
    : (row.prepared ?? (row.shapeErrors.length ? null : row.output));

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      a: { type: 'string' },
      b: { type: 'string' },
      dir: { type: 'string', default: '.tmp/model-ab' },
      model: { type: 'string', default: 'gpt-5.6-terra' },
      concurrency: { type: 'string', default: '6' },
      out: { type: 'string', default: '.tmp/pairwise.json' },
      // Model A/B: keep only this model's rows from each file and pair them on case,
      // locale and rep. Both files may be the same run.
      'a-model': { type: 'string' },
      'b-model': { type: 'string' },
      // Judge only reps 1..N, for a cheaper second-opinion sample.
      'max-rep': { type: 'string' },
    },
  });
  const judgeKey = keyForModel(values.model as string);
  loadProviderKeys([judgeKey]);
  if (!process.env[judgeKey]) throw new Error(`${judgeKey} is required (.env.local or Convex env)`);
  const maxRep = values['max-rep'] ? Number(values['max-rep']) : Infinity;
  const load = (file: string) => JSON.parse(readFileSync(`${values.dir}/${file}`, 'utf8')) as Row[];
  const aModel = values['a-model'] as string | undefined;
  const bModel = values['b-model'] as string | undefined;
  if (Boolean(aModel) !== Boolean(bModel)) throw new Error('--a-model and --b-model go together');
  const key = (r: Row) =>
    aModel ? `${r.caseName}|${r.locale}|${r.rep}` : `${r.caseName}|${r.locale}|${r.model}|${r.rep}`;
  const baseline = new Map(
    load(values.a as string)
      .filter((r) => !aModel || r.model === aModel)
      .map((r) => [key(r), r]),
  );
  const pairs = load(values.b as string)
    .filter((r) => (!bModel || r.model === bModel) && r.rep <= maxRep)
    .map((candidate) => ({ candidate, baseline: baseline.get(key(candidate)) }))
    .filter(
      (p): p is { candidate: Row; baseline: Row } =>
        !!p.baseline &&
        // An API error (429, quota) says nothing about the prompt: leave the pair out.
        !p.baseline.apiError &&
        !p.candidate.apiError &&
        taskContext(p.candidate.caseName, p.candidate.locale) !== null,
    );

  const results: Array<{
    key: string;
    caseName: string;
    locale: string;
    model: string;
    outcome: 'new' | 'old' | 'tie';
    reasons: string[];
  }> = [];
  let spend = 0;
  let next = 0;
  const workers = Array.from({ length: Number(values.concurrency) }, async () => {
    while (next < pairs.length) {
      const { candidate, baseline: base } = pairs[next++];
      const context = taskContext(candidate.caseName, candidate.locale)!;
      const language = PROMPT_LANGUAGE_NAME[candidate.locale as keyof typeof PROMPT_LANGUAGE_NAME] ?? candidate.locale;
      const oldOut = visible(base);
      const newOut = visible(candidate);
      let outcome: 'new' | 'old' | 'tie';
      const reasons: string[] = [];
      // A side with nothing to show (gate or shape failure) loses outright.
      if (!oldOut || !newOut) outcome = !oldOut && !newOut ? 'tie' : newOut ? 'new' : 'old';
      else {
        const [first, second] = await Promise.all([
          prefer(context, language, oldOut, newOut, values.model as string),
          prefer(context, language, newOut, oldOut, values.model as string),
        ]);
        spend += first.usd + second.usd;
        reasons.push(first.reason, second.reason);
        const newWins = first.winner === 'B' && second.winner === 'A';
        const oldWins = first.winner === 'A' && second.winner === 'B';
        outcome = newWins ? 'new' : oldWins ? 'old' : 'tie';
      }
      results.push({
        key: key(candidate),
        caseName: candidate.caseName,
        locale: candidate.locale,
        model: candidate.model,
        outcome,
        reasons,
      });
      console.log(`${key(candidate)} ${outcome}`);
    }
  });
  await Promise.all(workers);

  const tallyBy = (pick: (r: (typeof results)[number]) => string) => {
    const tallies = new Map<string, { new: number; old: number; tie: number }>();
    for (const r of results) {
      const tally = tallies.get(pick(r)) ?? { new: 0, old: 0, tie: 0 };
      tally[r.outcome]++;
      tallies.set(pick(r), tally);
    }
    return [...tallies.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([name, t]) => ({ name, ...t, p: signTestP(t.new, t.old) }));
  };
  const summary = tallyBy((r) => r.caseName).map(({ name, ...t }) => ({ caseName: name, ...t }));
  // A prompt A/B must hold in every locale, not only on the pooled total.
  const byLocale = tallyBy((r) => r.locale);
  const byLocaleModel = tallyBy((r) => `${r.locale}|${r.model}`);
  // A pooled locale can hide a case or a model that loses: ship decisions read these.
  const byCaseLocale = tallyBy((r) => `${r.caseName}|${r.locale}`);
  const byCaseLocaleModel = tallyBy((r) => `${r.caseName}|${r.locale}|${r.model}`);
  const total = summary.reduce((acc, s) => ({ new: acc.new + s.new, old: acc.old + s.old, tie: acc.tie + s.tie }), {
    new: 0,
    old: 0,
    tie: 0,
  });
  writeFileSync(
    values.out as string,
    JSON.stringify(
      {
        judgeModel: values.model,
        a: values.a,
        b: values.b,
        aModel,
        bModel,
        spend,
        summary,
        byLocale,
        byLocaleModel,
        byCaseLocale,
        byCaseLocaleModel,
        total,
        results,
      },
      null,
      2,
    ),
  );
  console.log('\ncase                  new  old  tie   p');
  for (const s of summary) {
    console.log(
      `${s.caseName.padEnd(20)} ${String(s.new).padStart(4)} ${String(s.old).padStart(4)} ${String(s.tie).padStart(4)}  ${s.p.toFixed(3)}`,
    );
  }
  console.log('\nslice                                  new  old  tie   p');
  for (const s of [...byLocale, ...byLocaleModel, ...byCaseLocale, ...byCaseLocaleModel]) {
    console.log(
      `${s.name.padEnd(38)} ${String(s.new).padStart(4)} ${String(s.old).padStart(4)} ${String(s.tie).padStart(4)}  ${s.p.toFixed(3)}`,
    );
  }
  console.log(
    `TOTAL                ${String(total.new).padStart(4)} ${String(total.old).padStart(4)} ${String(total.tie).padStart(4)}  ${signTestP(total.new, total.old).toFixed(4)}`,
  );
  console.log(`pairwise spend $${spend.toFixed(4)}`);
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});

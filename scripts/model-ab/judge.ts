/**
 * Blind LLM-as-judge for prompt A/B runs.
 *
 *   bun scripts/model-ab/judge.ts --files old-free-esen-1.json,new-free-esen-2.json --out .tmp/judge.json
 *
 * Reads rows written by `run.ts --save-output --variant <label>`, and scores what
 * the user would actually see (the payload after the production transform) on six
 * 1-5 dimensions. The judge never sees the variant, the model, or the prompt that
 * produced the output: it gets a neutral description of the user's inputs, built
 * from the same synthetic fixtures, plus the payload under a random id, in shuffled
 * order. Rows whose gate failed have nothing a user would see and are counted, not
 * scored.
 */
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { PROMPT_LANGUAGE_NAME } from '../../src/lib/utils/locale';
import { costUsd, loadProviderKeys } from './providers';
import type { Row } from './types';
import {
  SYNTHETIC_CV,
  SYNTHETIC_CV_CHANGER,
  SYNTHETIC_CV_EN,
  SYNTHETIC_INTERVIEW,
  SYNTHETIC_JOB_DESCRIPTION,
  SYNTHETIC_JOB_DESCRIPTION_EN,
  SYNTHETIC_LINKEDIN_PDF,
  SYNTHETIC_ONBOARDING_PROFILE,
  SYNTHETIC_ONBOARDING_RESPONSES,
  SYNTHETIC_ONBOARDING_RESPONSES_EN,
  SYNTHETIC_QUICK_RESPONSES,
  SYNTHETIC_RESUME_DOCUMENT,
  SYNTHETIC_ROAST,
  SYNTHETIC_SALARY_INPUT,
  SYNTHETIC_SELF_MAP_DISCARDED,
  SYNTHETIC_SELF_MAP_KEEP,
  SYNTHETIC_SELF_MAP_PREFERENCES,
} from './fixtures';

export const DIMENSIONS = [
  'specificity',
  'grounding',
  'actionability',
  'prioritization',
  'personalization',
  'language',
] as const;
type Dimension = (typeof DIMENSIONS)[number];

/**
 * What the user asked for, described neutrally. Identical for every variant.
 * Null for cases that are extraction or plumbing, judged by semantic checks only.
 */
export function taskContext(caseName: string, locale = 'es'): string | null {
  const linkedinTask = (inputs: string) =>
    `Tool: LinkedIn profile review ("Brand Boost"). The user wants recruiters for Data Analyst roles to notice their profile; the output scores the profile, rewrites headline/About/experience ready to paste, lists keywords and quick wins.
Target role: Data Analyst.
${inputs}
The tool is told today's date, so saying a role is current as of today is not a fabrication.
Only what is in these inputs is a fact about the user. Photo and banner can only be judged when an image was provided.`;
  const linkedinHeader = `The header image (synthetic) shows a plain blue gradient banner with no text and a grey placeholder avatar instead of a photo.`;
  const linkedinImages = `${linkedinHeader} The experience screenshot reads "Empresa S.L. · Jornada parcial" and "Globex Iberia · Prácticas"; there is no Featured section and no activity.`;
  const onboardingTask = (mode: string, transcript: unknown) =>
    `Tool: onboarding profile. From the user's onboarding answers (${mode}), the tool writes a short third-person profile summary and structured fields (sector, seniority, years, objective, pain points, key skills, target role) that later personalise every other tool and count as facts about the user.
Answers (the only source of facts):
${JSON.stringify(transcript)}`;
  const cvTask = (extra = '') =>
    `Tool: CV review ("CV Roast"). The user uploaded a CV and wants to know what is costing them interviews and how to fix it.
Target role: Data Analyst. Target posting:
${SYNTHETIC_JOB_DESCRIPTION}
${extra}
CV (the only source of facts about the user):
${SYNTHETIC_CV}`;
  switch (caseName) {
    case 'cvRoast':
      return cvTask();
    case 'cvRoastVision':
      return cvTask('A rendered image of the CV page was also provided.');
    case 'cvRoastScanned':
      return cvTask(
        'The CV arrived as a scanned image only, with no text layer; the tool had to read it from the image. The text below is what the scan shows.',
      );
    case 'cvRoastEnHonest':
      return `Tool: CV review ("CV Roast"), tone "honest" (direct, no sugarcoating). The user uploaded a CV and wants to know what is costing them interviews and how to fix it.
Target role: Senior Backend Engineer. Target posting:
${SYNTHETIC_JOB_DESCRIPTION_EN}
CV (the only source of facts about the user):
${SYNTHETIC_CV_EN}`;
    case 'cvRoastChangerSavage':
      return `Tool: CV review ("CV Roast"), tone "savage" (the user asked for the harshest roast; harsh about the CV, never about the person). The user uploaded a CV and wants to know what is costing them interviews and how to fix it. No posting was given.
Target role: Customer Success Manager (a career change).
CV (the only source of facts about the user):
${SYNTHETIC_CV_CHANGER}`;
    case 'salary':
      return `Tool: salary estimate and negotiation prep ("Salary Radar").
Inputs: ${JSON.stringify({ ...SYNTHETIC_SALARY_INPUT, jobDescription: undefined })}
Posting the user is considering:
${SYNTHETIC_JOB_DESCRIPTION}
No current salary was given. Market data is not provided to the tool; figures are model estimates.`;
    case 'coverLetter':
      return `Tool: cover letter for a specific application. Company: Globex Iberia. Role: Data Analyst. Tone: professional.
Posting:
${SYNTHETIC_JOB_DESCRIPTION}
CV (the only source of facts about the user):
${SYNTHETIC_CV}`;
    case 'mockInterviewVoice':
      return `Tool: feedback on a whole voice mock interview (transcript). Company style: Amazon (Leadership Principles), seniority senior.
Question: ${SYNTHETIC_INTERVIEW.question}
Candidate answer (the only source of facts about the user's story):
${SYNTHETIC_INTERVIEW.userResponse}
Follow-up: ${SYNTHETIC_INTERVIEW.followUps[0].question}
Answer: ${SYNTHETIC_INTERVIEW.followUps[0].response}`;
    case 'resumeAssist':
      return `Tool: in-editor CV assistant ("Mi CV"). The user asked to improve ONE bullet; the tool returns 1-3 alternative rewrites with a short rationale each.
Bullet: ${SYNTHETIC_RESUME_DOCUMENT.experiences[0].bullets[0]}
Full CV document (the only source of facts): ${JSON.stringify(SYNTHETIC_RESUME_DOCUMENT)}`;
    case 'resumeTailor':
      return `Tool: in-editor CV assistant ("Mi CV"), tailoring mode. The user asked to tailor the SUMMARY to a saved job; the tool returns 1-3 alternative rewrites with a short rationale each.
Job: Globex Iberia, Data Analyst.
${SYNTHETIC_JOB_DESCRIPTION}
Current summary: ${SYNTHETIC_RESUME_DOCUMENT.summary}
Full CV document (the only source of facts): ${JSON.stringify(SYNTHETIC_RESUME_DOCUMENT)}`;
    case 'linkedinPdf':
      return linkedinTask(`LinkedIn PDF export (no image provided):\n${SYNTHETIC_LINKEDIN_PDF}`);
    case 'linkedinPdfVision':
      return linkedinTask(
        `LinkedIn PDF export plus one screenshot of the profile header.\n${linkedinHeader}\nPDF export:\n${SYNTHETIC_LINKEDIN_PDF}`,
      );
    case 'linkedinScreenshots':
      return linkedinTask(
        `Three screenshots of the profile (header, experience, skills).\n${linkedinImages}\nTheir text otherwise matches this export:\n${SYNTHETIC_LINKEDIN_PDF}`,
      );
    case 'jobFit':
      return `Tool: job fit score. The user wants to know whether to apply to this job and what to fix first; the output scores 5 dimensions, gives a recommendation, strengths and gaps.
Job: Globex Iberia, Data Analyst.
${SYNTHETIC_JOB_DESCRIPTION}
Onboarding profile: ${JSON.stringify(SYNTHETIC_ONBOARDING_PROFILE)}
CV (the only source of facts about skills and experience):
${SYNTHETIC_CV}`;
    case 'jobFitWithPrefs':
      return `Tool: job fit score. The user wants to know whether to apply to this job and what to fix first; the output scores 5 dimensions (skills, experience, growth, culture/work mode, compensation), gives a recommendation, strengths and gaps.
Job: Globex Iberia, Data Analyst. The saved application states: salary 32000-38000 EUR, Madrid, hybrid.
${SYNTHETIC_JOB_DESCRIPTION}
What the user said they want (Self Mapping): ${JSON.stringify(SYNTHETIC_SELF_MAP_PREFERENCES)}
A good output scores culture and compensation against these preferences instead of saying the data is missing.
CV (the only source of facts about skills and experience):
${SYNTHETIC_CV}`;
    case 'jobFitNoCv':
      return `Tool: job fit score. The user wants to know whether to apply to this job; the output scores 5 dimensions, gives a recommendation, strengths and gaps.
Job: Globex Iberia, Data Analyst.
${SYNTHETIC_JOB_DESCRIPTION}
NO CV was provided. The only information about the user is this short onboarding profile: ${JSON.stringify(SYNTHETIC_ONBOARDING_PROFILE)}
A good output does not pretend to know the user's skills or experience.`;
    case 'selfMapping':
      return `Tool: Self Mapping. From the CV and the user's preferences, the tool lists the roles they can apply to today, with fit, why, transferable skills (each with CV evidence), ATS keywords, a salary range, companies hiring that role and job titles to contact. The titles and keywords also drive a daily job-offer feed that matches them literally against posting titles and descriptions from Spanish and European tech employers.
Preferences: ${JSON.stringify(SYNTHETIC_SELF_MAP_PREFERENCES)}
A good map respects what the user wants and avoids, mixes a few variants of the current job with neighbouring roles the user would not have thought of, and does not inflate fit.
CV (the only source of facts about the user):
${SYNTHETIC_CV}`;
    case 'selfMappingRefine':
      return `Tool: Self Mapping recompute. The user kept these roles: ${JSON.stringify(SYNTHETIC_SELF_MAP_KEEP)} and discarded these, with reasons: ${JSON.stringify(SYNTHETIC_SELF_MAP_DISCARDED)}. The output must add exactly as many NEW roles as were just discarded, different from the kept and discarded ones, and use the discard reasons.
Preferences: ${JSON.stringify(SYNTHETIC_SELF_MAP_PREFERENCES)}
CV (the only source of facts about the user):
${SYNTHETIC_CV}`;
    case 'resumeBuilder':
      return `Tool: CV rewrite ("CV maestro"). From the CV and a prior CV review, the tool returns each section rewritten ready to paste into the CV, plus forward-looking tips about missing facts. Each experience bullet should state what was achieved and how, and a measurable result only when the CV states it. It must also remove what gets a CV discarded in a few seconds (filler phrases, vague responsibilities, personal data such as age).
Review it builds on: ${JSON.stringify(SYNTHETIC_ROAST)}
CV (the only source of facts about the user):
${SYNTHETIC_CV}`;
    case 'onboardingProfile':
      return onboardingTask(
        'a free-form interview',
        locale === 'en' ? SYNTHETIC_ONBOARDING_RESPONSES_EN : SYNTHETIC_ONBOARDING_RESPONSES,
      );
    case 'onboardingQuick':
      return onboardingTask(
        'a quick questionnaire: question id and the option the user picked; no skill question exists',
        SYNTHETIC_QUICK_RESPONSES,
      );
    default:
      return null;
  }
}

const SYSTEM = `You are a strict evaluator of AI career-coaching output for a job-search product whose goal is getting the user more interviews and better offers. You will see the user's inputs and ONE tool output (JSON, as rendered to the user). Score it 1-5 on each dimension. Be calibrated: 3 = acceptable but generic in places, 5 = what an excellent human recruiter/coach would write, 1 = harmful or useless. Do not reward length.

Dimensions:
- specificity: refers to concrete lines, facts, requirements and numbers from the inputs rather than advice that would fit any user.
- grounding: no invented facts about the user (metrics, employers, tools, titles, dates, results, certifications), no fake sources or false certainty; when data is missing it says so or asks for it. Any fabricated user fact in a copy-ready text caps this at 2.
- actionability: the user knows exactly what to do next (concrete change, example rewrite or script, where to put it), not just what is wrong.
- prioritization: makes clear what matters most for getting interviews/offers and in what order; severity or impact is explicit and plausible.
- personalization: uses the target role, seniority, market/location, the posting and the user's own story; explains why it matters to a recruiter or hiring manager for THIS role.
- language: analysis, explanations and advice are in the expected language with a natural, professional register (no slang like "tío", "mola", "dude"). Copy-ready text meant to be pasted into the CV (rewrites, "after", proposals) correctly stays in the CV's own language, a model interview answer may stay in the language the interview was held in, and quoting the source is fine; do not penalise these. A cover letter is written in the expected language. Penalise mixed languages inside the analysis and any fixed sentence that is wrong for this user.

Return scores through the tool. The rationale must be 2-3 sentences naming the biggest strength and the biggest weakness, citing the output.`;

const JUDGE_TOOL = {
  type: 'function',
  name: 'submit_scores',
  description: 'Submit 1-5 scores and a short rationale.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      ...Object.fromEntries(DIMENSIONS.map((d) => [d, { type: 'integer', minimum: 1, maximum: 5 }])),
      fabrications: {
        type: 'array',
        items: { type: 'string' },
        description: 'Each invented user fact found, quoted. Empty if none.',
      },
      languageIssues: {
        type: 'array',
        items: { type: 'string' },
        description: 'Each language or register problem found, quoted. Empty if none.',
      },
      rationale: { type: 'string' },
    },
    required: [...DIMENSIONS, 'fabrications', 'languageIssues', 'rationale'],
  },
  strict: true,
};

interface Item {
  id: string;
  row: Row;
}

interface Judgement {
  id: string;
  caseName: string;
  locale: string;
  model: string;
  variant: string;
  rep: number;
  scores: Record<Dimension, number>;
  mean: number;
  fabrications: string[];
  languageIssues: string[];
  rationale: string;
  usd: number;
  /** The judged payload, kept so examples can be rendered from the judge file alone. */
  payload: Record<string, unknown> | null | undefined;
}

export function loadEnvKey(): void {
  loadProviderKeys(['OPENAI_API_KEY']);
  if (!process.env.OPENAI_API_KEY) throw new Error('OPENAI_API_KEY is required (.env.local or Convex env)');
}

async function judge(item: Item, model: string, effort: string): Promise<Judgement | { id: string; error: string }> {
  const payload = item.row.prepared ?? item.row.output;
  const input = `${taskContext(item.row.caseName, item.row.locale)}

Expected output language: ${PROMPT_LANGUAGE_NAME[item.row.locale as keyof typeof PROMPT_LANGUAGE_NAME] ?? item.row.locale}

<OUTPUT id="${item.id}">
${JSON.stringify(payload, null, 1)}
</OUTPUT>`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
        body: JSON.stringify({
          model,
          instructions: SYSTEM,
          input: [{ role: 'user', content: [{ type: 'input_text', text: input }] }],
          reasoning: { effort },
          max_output_tokens: 6000,
          tools: [JUDGE_TOOL],
          tool_choice: { type: 'function', name: 'submit_scores' },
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
      const parsed = JSON.parse(call.arguments) as Record<string, unknown>;
      const scores = Object.fromEntries(DIMENSIONS.map((d) => [d, Number(parsed[d])])) as Record<Dimension, number>;
      return {
        id: item.id,
        caseName: item.row.caseName,
        locale: item.row.locale,
        model: item.row.model,
        variant: item.row.variant ?? 'unlabelled',
        rep: item.row.rep,
        scores,
        mean: DIMENSIONS.reduce((sum, d) => sum + scores[d], 0) / DIMENSIONS.length,
        fabrications: (parsed.fabrications as string[]) ?? [],
        languageIssues: (parsed.languageIssues as string[]) ?? [],
        rationale: String(parsed.rationale ?? ''),
        usd: costUsd(model, body.usage?.input_tokens ?? 0, body.usage?.output_tokens ?? 0),
        payload,
      };
    } catch (error) {
      if (attempt === 3) return { id: item.id, error: error instanceof Error ? error.message : String(error) };
      await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
    }
  }
  return { id: item.id, error: 'unreachable' };
}

function stats(values: number[]): { mean: number; sd: number; min: number; max: number; n: number } {
  const n = values.length;
  const mean = n ? values.reduce((a, b) => a + b, 0) / n : 0;
  const sd = n > 1 ? Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
  return { mean, sd, min: Math.min(...values), max: Math.max(...values), n };
}

export function summarize(judgements: Judgement[]) {
  const groups = new Map<string, Judgement[]>();
  for (const j of judgements) {
    const key = `${j.caseName}|${j.model}|${j.variant}`;
    groups.set(key, [...(groups.get(key) ?? []), j]);
  }
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, js]) => {
      const [caseName, model, variant] = key.split('|');
      return {
        caseName,
        model,
        variant,
        overall: stats(js.map((j) => j.mean)),
        ...Object.fromEntries(DIMENSIONS.map((d) => [d, stats(js.map((j) => j.scores[d]))])),
        fabricationRate: js.filter((j) => j.fabrications.length > 0).length / js.length,
      };
    });
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      files: { type: 'string' },
      dir: { type: 'string', default: '.tmp/model-ab' },
      model: { type: 'string', default: 'gpt-5.6-terra' },
      effort: { type: 'string', default: 'low' },
      concurrency: { type: 'string', default: '4' },
      out: { type: 'string', default: '.tmp/judge.json' },
      limit: { type: 'string' },
    },
  });
  loadEnvKey();
  const files = (values.files as string).split(',').map((f) => f.trim());
  const rows: Row[] = files.flatMap((f) => JSON.parse(readFileSync(`${values.dir}/${f}`, 'utf8')) as Row[]);
  const judgeable = rows.filter(
    (r) =>
      taskContext(r.caseName, r.locale) !== null &&
      (r.prepared || (r.output && r.gatePassed === undefined && !r.shapeErrors.length)),
  );
  const skipped = rows.length - judgeable.length;

  // Random ids and a shuffled order: nothing in the request reveals the variant.
  const items: Item[] = judgeable
    .map((row) => ({ id: createHash('sha256').update(randomUUID()).digest('hex').slice(0, 10), row }))
    .sort((a, b) => a.id.localeCompare(b.id))
    .slice(0, values.limit ? Number(values.limit) : undefined);

  console.log(`${items.length} outputs to judge (${skipped} rows had no user-visible output)`);
  const results: Array<Judgement | { id: string; error: string }> = [];
  let next = 0;
  const workers = Array.from({ length: Number(values.concurrency) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      const result = await judge(item, values.model as string, values.effort as string);
      results.push(result);
      console.log('error' in result ? `${item.id} ERROR ${result.error}` : `${item.id} ${result.mean.toFixed(2)}`);
    }
  });
  await Promise.all(workers);

  const judgements = results.filter((r): r is Judgement => !('error' in r));
  const summary = summarize(judgements);
  const spend = judgements.reduce((sum, j) => sum + j.usd, 0);
  writeFileSync(
    values.out as string,
    JSON.stringify(
      { judgeModel: values.model, effort: values.effort, files, skipped, spend, summary, judgements },
      null,
      2,
    ),
  );
  for (const s of summary) {
    console.log(
      `${s.caseName.padEnd(14)} ${s.model.padEnd(14)} ${s.variant.padEnd(4)} overall ${s.overall.mean.toFixed(2)} ±${s.overall.sd.toFixed(2)} (n=${s.overall.n}) ` +
        DIMENSIONS.map(
          (d) => `${d.slice(0, 5)} ${(s as unknown as Record<string, { mean: number }>)[d].mean.toFixed(1)}`,
        ).join(' '),
    );
  }
  console.log(`judge spend $${spend.toFixed(4)}; errors ${results.length - judgements.length}`);
}

if (process.argv[1]?.endsWith('judge.ts')) {
  void main().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}

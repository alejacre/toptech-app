/**
 * Model A/B harness.
 *
 *   bun scripts/model-ab/run.ts                                   # free tier, es
 *   bun scripts/model-ab/run.ts --tier paid --reps 10
 *   bun scripts/model-ab/run.ts --models gpt-5.6-sol --features cvRoast
 *   bun scripts/model-ab/run.ts --locale es,en,fr,it --concurrency 3
 *
 * Sends the EXACT params the production builders emit to each model with the same
 * forced single tool, then scores every response the way production does. Reads
 * keys from `.env.local`, falling back to the Convex deployment env. Rows are
 * written to `.tmp/model-ab/`.
 *
 * Reading the output:
 * - `shape` is the Convex validator of that feature's save mutation. It is the
 *   floor: a payload that fails it loses the user's analysis AFTER the job
 *   reported success, and nine of the fourteen calls have nothing else.
 * - `gate` is the FIRST-PASS semantic rate. Production allows extra full calls
 *   with a correction hint, so its effective rate is higher; first pass is the
 *   fair comparison because retries cost money and latency.
 * - `raw violations` counts invariant hits on the unsanitized payload: how much
 *   repair the model imposed even when the gate ended up passing.
 * - API errors (429/529/quota) are counted separately, never as quality failures.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type { SupportedLocale } from '../../src/lib/ai/client';
import { buildCases, type Case } from './cases';
import { tierForModel, type ModelTier } from '../../src/lib/constants/ai-models';
import { formatShapeErrors, validateAgainstConvex } from '../../convex/lib/convexShape';
import { hasCorruptToolInput } from '../../convex/lib/toolOutputHealth';
import type { Row } from './types';
import { callAnthropic, callOpenAI, costUsd, keyForModel, loadProviderKeys, splitModelId } from './providers';

const TIERS: Record<string, string[]> = {
  // Baseline first, candidate second: gpt-5.6-luna is the free model gpt-6-luna
  // replaced (ADR 0008), kept so a rerun compares against the last incumbent.
  free: ['gpt-5.6-luna', 'gpt-6-luna'],
  paid: ['claude-sonnet-5', 'gpt-5.6-terra', 'gpt-5.6-sol'],
};

async function runCase(
  model: string,
  caseName: string,
  testCase: Case,
  locale: string,
  rep: number,
  meta: { variant?: string; saveOutput: boolean },
): Promise<Row> {
  const call = model.startsWith('claude') ? callAnthropic : callOpenAI;
  const result = await call(model, testCase.params);
  const row: Row = {
    feature: testCase.feature,
    caseName,
    locale,
    model,
    rep,
    apiError: result.output === null && /^(api|transport):/.test(result.failure ?? ''),
    toolPayload: result.output !== null,
    corruptToolInput: result.output !== null && hasCorruptToolInput(result.output),
    hasImages: testCase.hasImages,
    truncated: result.truncated,
    shapeErrors: [],
    failure: result.failure,
    rawViolations: [],
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    ms: result.ms,
    usd: costUsd(model, result.inputTokens, result.outputTokens),
    ...(meta.variant && { variant: meta.variant }),
    ...(meta.saveOutput && { output: result.output }),
  };
  if (!result.output) return row;
  // Match production: a corrupt payload never reaches a validator or a gate, it
  // is re-rolled. Scoring it here would blame the model for a failure the retry
  // budget absorbs.
  if (row.corruptToolInput) {
    row.failure ??= 'corrupt: pseudo-XML tool input, production re-rolls';
    return row;
  }

  // Violations are counted on the RAW payload: how much repair the model imposed
  // even when the transform below rescued it.
  if (testCase.rawViolations) {
    row.rawViolations = testCase.rawViolations(result.output);
  }

  // Run the production transform first. Its result is what Convex would receive,
  // so the shape check must see that and not the raw tool payload.
  let prepared: Record<string, unknown> | null = result.output;
  if (testCase.prepare) {
    try {
      prepared = testCase.prepare(result.output);
      if (testCase.prepareIsGate) row.gatePassed = true;
    } catch (error) {
      prepared = null;
      const reason = error instanceof Error ? error.message.slice(0, 200) : String(error);
      if (testCase.prepareIsGate) {
        row.gatePassed = false;
        row.failure ??= `gate: ${reason}`;
      } else {
        row.failure ??= `prepare: ${reason}`;
      }
    }
  }
  if (prepared === null) return row;
  if (meta.saveOutput) row.prepared = prepared;

  if (testCase.shape) {
    const errors = validateAgainstConvex(testCase.shape, prepared);
    row.shapeValid = errors.length === 0;
    row.shapeErrors = errors.map((error) => `${error.path || '(root)'}: ${error.problem}`);
    if (!row.shapeValid) row.failure ??= `shape: ${formatShapeErrors(errors)}`;
  }
  if (testCase.semantic) {
    try {
      testCase.semantic(prepared);
      row.semanticPassed = true;
    } catch (error) {
      row.semanticPassed = false;
      row.failure ??= `semantic: ${error instanceof Error ? error.message.slice(0, 200) : String(error)}`;
    }
  }
  return row;
}

/** Bounded parallelism: OpenAI and Anthropic both 429 above a handful in flight. */
async function pool<T>(tasks: Array<() => Promise<T>>, limit: number, onDone: (value: T) => void): Promise<T[]> {
  const results: T[] = [];
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, tasks.length) }, async () => {
    while (next < tasks.length) {
      const index = next++;
      const value = await tasks[index]();
      results[index] = value;
      onDone(value);
    }
  });
  await Promise.all(workers);
  return results;
}

function describeRow(row: Row): string {
  const marks = [
    `tool=${row.toolPayload ? 'yes' : 'NO'}`,
    row.shapeValid === undefined ? 'shape=n/a' : `shape=${row.shapeValid ? 'ok' : 'FAIL'}`,
    row.semanticPassed === undefined ? '' : `semantic=${row.semanticPassed ? 'ok' : 'FAIL'}`,
    row.gatePassed === undefined ? '' : `gate=${row.gatePassed ? 'pass' : 'FAIL'}`,
    row.truncated ? 'TRUNCATED' : '',
    row.corruptToolInput ? 'CORRUPT' : '',
  ].filter(Boolean);
  return (
    `${row.caseName} | ${row.locale} | ${row.model} | rep ${row.rep} | ${marks.join(' ')} ` +
    `raw=${row.rawViolations.length} ${row.ms}ms ${row.inputTokens}/${row.outputTokens}tok $${row.usd.toFixed(4)}` +
    (row.failure ? `\n    ${row.failure}` : '')
  );
}

function percentile(values: number[], fraction: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(fraction * sorted.length))];
}

function summarize(rows: Row[], models: string[]): void {
  console.log('\n=== summary (gate = FIRST-PASS; production retries) ===');
  const caseNames = [...new Set(rows.map((row) => row.caseName))];
  for (const model of models) {
    for (const caseName of caseNames) {
      const all = rows.filter((row) => row.model === model && row.caseName === caseName);
      if (all.length === 0) continue;
      const scored = all.filter((row) => !row.apiError);
      const apiErrors = all.length - scored.length;
      if (scored.length === 0) {
        console.log(
          `${caseName.padEnd(22)} ${model.padEnd(26)} no usable calls (${apiErrors}/${all.length} API errors)`,
        );
        continue;
      }
      const ratio = (predicate: (row: Row) => boolean | undefined) => {
        const applicable = scored.filter((row) => predicate(row) !== undefined);
        return applicable.length === 0
          ? 'n/a'
          : `${applicable.filter((row) => predicate(row)).length}/${applicable.length}`;
      };
      const mean = (pick: (row: Row) => number) => scored.reduce((sum, row) => sum + pick(row), 0) / scored.length;
      console.log(
        `${caseName.padEnd(22)} ${model.padEnd(26)} shape ${ratio((r) => r.shapeValid).padEnd(6)} ` +
          `sem ${ratio((r) => r.semanticPassed).padEnd(6)} gate ${ratio((r) => r.gatePassed).padEnd(6)} ` +
          `raw ${mean((r) => r.rawViolations.length).toFixed(1)} | ` +
          `p95 ${(
            percentile(
              scored.map((r) => r.ms),
              0.95,
            ) / 1000
          ).toFixed(1)}s | $${mean((r) => r.usd).toFixed(4)}` +
          (apiErrors > 0 ? ` | ${apiErrors} API err` : '') +
          (scored.some((r) => r.truncated) ? ' | TRUNCATION' : '') +
          (() => {
            const corrupt = scored.filter((r) => r.corruptToolInput).length;
            return corrupt > 0 ? ` | ${corrupt}/${scored.length} corrupt (re-rolled)` : '';
          })(),
      );
    }
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      tier: { type: 'string', default: 'free' },
      models: { type: 'string' },
      reps: { type: 'string', default: '2' },
      features: { type: 'string' },
      locale: { type: 'string', default: 'es' },
      concurrency: { type: 'string', default: '3' },
      out: { type: 'string', default: '.tmp/model-ab' },
      // Prompt A/B: label the rows and keep the payloads so judge.ts can score them blind.
      variant: { type: 'string' },
      'save-output': { type: 'boolean', default: false },
      // Build every model's cases as this tier gets them, so a candidate that is not in
      // MODEL_REGISTRY (which would resolve to the free tier) gets the paid prompts.
      'case-tier': { type: 'string' },
    },
  });

  const models = values.models ? values.models.split(',').map((model) => model.trim()) : TIERS[values.tier as string];
  if (!models) throw new Error(`Unknown tier "${values.tier}" (use free or paid, or pass --models)`);
  const caseTier = values['case-tier'] as ModelTier | undefined;
  if (caseTier && caseTier !== 'haiku' && caseTier !== 'sonnet') throw new Error('--case-tier is haiku or sonnet');
  const requiredKeys = [...new Set(models.map(keyForModel))];
  loadProviderKeys(requiredKeys);
  for (const key of requiredKeys) {
    if (!process.env[key]) throw new Error(`${key} is required (.env.local or Convex env)`);
  }
  const reps = Number(values.reps);
  const locales = (values.locale as string).split(',').map((locale) => locale.trim()) as SupportedLocale[];
  const concurrency = Number(values.concurrency);

  const tasks: Array<() => Promise<Row>> = [];
  for (const locale of locales) {
    const casesByTier = {
      haiku: buildCases(locale, 'haiku'),
      sonnet: buildCases(locale, 'sonnet'),
    };
    const selected = values.features
      ? (values.features as string).split(',').map((name) => name.trim())
      : Object.keys(casesByTier.haiku);
    for (const name of selected) {
      for (const model of models) {
        const cases = casesByTier[caseTier ?? tierForModel(splitModelId(model).model)];
        const testCase = cases[name];
        if (!testCase) throw new Error(`Unknown case "${name}". Known: ${Object.keys(cases).join(', ')}`);
        for (let rep = 1; rep <= reps; rep++) {
          tasks.push(() =>
            runCase(model, name, testCase, locale, rep, {
              variant: values.variant as string | undefined,
              saveOutput: Boolean(values['save-output']),
            }),
          );
        }
      }
    }
  }

  console.log(`${tasks.length} calls: ${models.length} model(s) x ${locales.join(',')} x ${reps} rep(s)\n`);
  const rows = await pool(tasks, concurrency, (row) => console.log(describeRow(row)));

  mkdirSync(values.out as string, { recursive: true });
  const variantTag = values.variant ? `${values.variant}-` : '';
  const outFile = `${values.out}/${variantTag}${values.tier}-${locales.join('')}-${Date.now()}.json`;
  writeFileSync(outFile, JSON.stringify(rows, null, 2));

  summarize(rows, models);
  console.log(`total spend $${rows.reduce((sum, row) => sum + row.usd, 0).toFixed(4)} — rows written to ${outFile}`);
}

void main().catch((error) => {
  console.error(error);
  process.exit(1);
});

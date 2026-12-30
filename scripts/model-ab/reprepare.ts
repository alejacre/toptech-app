/**
 * Re-run the CURRENT production transform and save-shape check over raw payloads
 * saved by `run.ts --save-output`, without calling any model.
 *
 *   bun scripts/model-ab/reprepare.ts --files old-paid-esen-1.json,new-paid-esen-2.json
 *
 * A prompt A/B must hold the validator constant: when a gate or sanitizer changes
 * between two runs, re-preparing both sides attributes the difference to the
 * prompt and not to the transform. Writes `<file>.reprepared.json` next to each input.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type { SupportedLocale } from '../../src/lib/ai/client';
import { validateAgainstConvex } from '../../convex/lib/convexShape';
import { buildCases } from './cases';
import { tierForModel } from '../../src/lib/constants/ai-models';
import type { Row } from './types';

const { values } = parseArgs({
  options: { files: { type: 'string' }, dir: { type: 'string', default: '.tmp/model-ab' } },
});

for (const file of (values.files as string).split(',').map((f) => f.trim())) {
  const rows = JSON.parse(readFileSync(`${values.dir}/${file}`, 'utf8')) as Row[];
  let changed = 0;
  for (const row of rows) {
    if (!row.output) continue;
    const testCase = buildCases(row.locale as SupportedLocale, tierForModel(row.model))[row.caseName];
    let prepared: Record<string, unknown> | null = row.output;
    if (testCase.prepare) {
      try {
        prepared = testCase.prepare(row.output);
        if (testCase.prepareIsGate) row.gatePassed = true;
      } catch {
        prepared = null;
        if (testCase.prepareIsGate) row.gatePassed = false;
      }
    }
    if (prepared && testCase.shape) {
      row.shapeValid = validateAgainstConvex(testCase.shape, prepared).length === 0;
    }
    if (JSON.stringify(prepared) !== JSON.stringify(row.prepared)) changed++;
    row.prepared = prepared;
  }
  const out = file.replace(/\.json$/u, '.reprepared.json');
  writeFileSync(`${values.dir}/${out}`, JSON.stringify(rows, null, 2));
  console.log(`${file}: ${rows.length} rows, ${changed} prepared payloads changed -> ${out}`);
}

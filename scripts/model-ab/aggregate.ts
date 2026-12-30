/**
 * Roll the run files of one sweep into the tables an ADR needs: per-model
 * shape/semantic/gate ratios, the depth phase broken out per feature, and p95
 * latency from the concurrency-1 run only, which is the sole latency number
 * comparable to a production budget.
 *
 * Point FILES at the runs of the sweep being reported. Naming them explicitly is
 * the point: a sweep mixes exploratory runs with definitive ones, and averaging
 * them together silently reports numbers from a harness that has since changed.
 *
 *   bun scripts/model-ab/aggregate.ts
 */
import fs from 'node:fs';
import type { Row } from './types';
// Only the definitive phases, all run with the final case set and the production
// transform in place. Excludes the pre-`prepare` exploratory runs (whose LinkedIn
// shape failures were the harness checking the raw payload) and the strict on/off
// experiment (which deliberately modified the tool).
const FILES = {
  A: 'free-es-1788364288214.json',
  B: 'paid-es-1788368374911.json',
  C: 'free-enfrit-1788371155157.json',
  'C-it': 'free-it-1788372525663.json',
  D1: 'free-es-1788373490957.json',
  D2: 'free-es-1788375335032.json',
  D3: 'free-es-1788375697808.json',
};
type ReportedRow = Row & { phase: string };
const rows: ReportedRow[] = [];
for (const [phase, f] of Object.entries(FILES)) {
  for (const r of JSON.parse(fs.readFileSync('.tmp/model-ab/' + f, 'utf8'))) rows.push({ ...r, phase });
}
const MODELS = ['claude-haiku-4-5-20251001', 'gpt-5.6-luna', 'claude-sonnet-5', 'gpt-5.6-terra', 'gpt-5.6-sol'];
const ratio = (rs: ReportedRow[], pick: (row: ReportedRow) => boolean | undefined) => {
  const a = rs.filter((r) => pick(r) !== undefined);
  return `${a.filter(pick).length}/${a.length}`;
};
console.log(`total rows ${rows.length}\n`);
for (const m of MODELS) {
  const all = rows.filter((r) => r.model === m);
  if (!all.length) continue;
  const ok = all.filter((r) => !r.apiError && !r.corruptToolInput);
  const usd = all.reduce((s, r) => s + r.usd, 0);
  console.log(
    `${m.padEnd(26)} n=${String(all.length).padStart(4)} shape ${ratio(ok, (r) => r.shapeValid).padEnd(8)}` +
      ` sem ${ratio(ok, (r) => r.semanticPassed).padEnd(8)} gate ${ratio(ok, (r) => r.gatePassed).padEnd(8)}` +
      ` corrupt ${all.filter((r) => r.corruptToolInput).length} trunc ${all.filter((r) => r.truncated).length}` +
      ` apiErr ${all.filter((r) => r.apiError).length} $${usd.toFixed(2)} avg $${(usd / (all.length || 1)).toFixed(4)}`,
  );
  const fails = ok.filter((r) => r.shapeValid === false);
  for (const f of fails)
    console.log(`     shape FAIL ${f.phase} ${f.caseName} ${f.locale}: ${String(f.failure).slice(7, 90)}`);
}
console.log('\n=== gated features, depth phase only (10 reps) ===');
for (const m of MODELS) {
  const rs = rows.filter((r) => r.model === m && (r.phase === 'D2' || r.phase === 'D3') && !r.apiError);
  if (!rs.length) continue;
  for (const c of [...new Set(rs.map((r) => r.caseName))]) {
    const cs = rs.filter((r) => r.caseName === c);
    console.log(
      `${m.padEnd(26)} ${c.padEnd(16)} gate ${ratio(cs, (r) => r.gatePassed).padEnd(7)} shape ${ratio(cs, (r) => r.shapeValid).padEnd(7)} sem ${ratio(cs, (r) => r.semanticPassed)}`,
    );
  }
}
console.log('\n=== p95 at concurrency 1, MCP-reachable features (45s budget) ===');
const d1 = rows.filter((r) => r.phase === 'D1' && !r.apiError);
for (const c of [...new Set(d1.map((r) => r.caseName))]) {
  const line = MODELS.filter((m) => d1.some((r) => r.model === m))
    .map((m) => {
      const ms = d1
        .filter((r) => r.model === m && r.caseName === c)
        .map((r) => r.ms)
        .sort((a, b) => a - b);
      return `${m.replace('gpt-5.6-', '')} ${(ms[Math.min(ms.length - 1, Math.floor(0.95 * ms.length))] / 1000).toFixed(1)}s`;
    })
    .join('  ');
  console.log(`${c.padEnd(16)} ${line}`);
}
console.log(`\nTOTAL SPEND (definitive phases) $${rows.reduce((s, r) => s + r.usd, 0).toFixed(2)}`);

/**
 * Prints pass rates, latency percentiles and costs for one or more rounds:
 *   bun scripts/voice-eval/summarize.ts r1-baseline [r5-final ...]
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { RunResult } from './interview';
import { RULE_IDS, type JudgeResult } from './judge';
import { EVIDENCE_DIR, ledgerTotal, sum } from './openai';

function pct(xs: number[], p: number): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
}

for (const round of process.argv.slice(2)) {
  const dir = path.join(EVIDENCE_DIR, 'rounds', round);
  const runs: { r: RunResult; j?: JudgeResult }[] = readdirSync(dir)
    .filter((f) => f.endsWith('.json') && !f.endsWith('judge.json') && f !== 'session-patch.json')
    .map((f) => {
      const r = JSON.parse(readFileSync(path.join(dir, f), 'utf8')) as RunResult;
      const jp = path.join(dir, f.replace('.json', '.judge.json'));
      return { r, j: existsSync(jp) ? (JSON.parse(readFileSync(jp, 'utf8')) as JudgeResult) : undefined };
    });
  console.log(`\n## ${round} (${runs.length} runs)\n`);
  console.log('| rule | pass | fail | n/a | pass rate | failing runs |\n|---|---|---|---|---|---|');
  for (const id of RULE_IDS) {
    const v = runs.filter((x) => x.j).map((x) => ({ id: x.r.spec.id, v: x.j!.rules[id].verdict }));
    const pass = v.filter((x) => x.v === 'pass').length;
    const fail = v.filter((x) => x.v === 'fail');
    const na = v.length - pass - fail.length;
    const rate = pass + fail.length ? Math.round((100 * pass) / (pass + fail.length)) : NaN;
    console.log(`| ${id} | ${pass} | ${fail.length} | ${na} | ${rate}% | ${fail.map((x) => x.id).join(', ')} |`);
  }
  const turns = runs.flatMap((x) => x.r.turns.slice(1));
  const a = turns.map((t) => t.latency.speechStoppedToAudioMs).filter((n): n is number => typeof n === 'number');
  const b = turns.map((t) => t.latency.speechEndToAudioMs).filter((n): n is number => typeof n === 'number');
  const vad = turns.map((t) => t.latency.vadDelayMs).filter((n): n is number => typeof n === 'number');
  const open = runs
    .map((x) => x.r.turns[0]?.latency.openingToAudioMs)
    .filter((n): n is number => typeof n === 'number');
  console.log(
    `\nLatency (ms, ${a.length} turns): speech_stopped→first audio p50 ${pct(a, 50)} p95 ${pct(a, 95)} | speech end→first audio p50 ${pct(b, 50)} p95 ${pct(b, 95)} | VAD delay p50 ${pct(vad, 50)} p95 ${pct(vad, 95)} max ${Math.max(...vad)} | opening p50 ${pct(open, 50)} p95 ${pct(open, 95)}`,
  );
  const overlaps = runs.reduce((acc, x) => acc + x.r.overlaps.length, 0);
  const audible = runs.reduce((acc, x) => acc + x.r.overlaps.filter((o) => o.transcript).length, 0);
  const manual = turns.filter((t) => t.manualCommit).length;
  console.log(
    `Premature responses during candidate speech: ${overlaps} (with audible audio: ${audible}); manual commits: ${manual}`,
  );
  console.log(
    '\n| run | min | sim s | stop | end reason | turns | realtime $ | $/min (rt+stt) | audio in | cached audio | text in | audio out | stt $ | tts $ | cand $ | judge $ |',
  );
  console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const { r, j } of runs) {
    const u = r.usage;
    const rt = sum(u.realtimeUsd);
    const perMin = (rt + u.transcriptionUsd) / (r.simDurationSec / 60);
    console.log(
      `| ${r.spec.id} | ${r.spec.config.durationMinutes} | ${r.simDurationSec} | ${r.stopReason} | ${r.endInterview.reason ?? '-'} | ${r.turns.length} | ${rt.toFixed(3)} | ${perMin.toFixed(3)} | ${u.realtimeUsd.audioIn.toFixed(3)} | ${u.realtimeUsd.audioCached.toFixed(4)} | ${(u.realtimeUsd.textIn + u.realtimeUsd.textCached).toFixed(3)} | ${u.realtimeUsd.audioOut.toFixed(3)} | ${u.transcriptionUsd.toFixed(4)} | ${u.ttsUsd.toFixed(3)} | ${u.candidateUsd.toFixed(3)} | ${(j?.usd ?? 0).toFixed(3)} |`,
    );
  }
  const findings = runs.flatMap((x) => x.r.findings.map((f) => `${x.r.spec.id}: ${f}`));
  if (findings.length) console.log('\nFindings:\n' + findings.map((f) => `- ${f}`).join('\n'));
}
console.log(`\nLedger total: $${ledgerTotal().toFixed(2)}`);

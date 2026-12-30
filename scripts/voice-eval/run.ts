/**
 * Usage (Node 24):
 *   bun scripts/voice-eval/run.ts --round r1 [--only strong-es,vague-en] [--concurrency 6]
 *     [--rejudge] [--patch '{"reasoning":{"effort":"low"}}'] [--minutes 10] [--model gpt-realtime-2.1-mini]
 * Writes rounds/<round>/<run>.json|.md|.judge.json under the evidence dir and
 * appends every measured cost to ledger.jsonl. Stops starting runs at $13.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildVoiceInterviewerPrompt } from '../../src/lib/ai/prompts/mock-interview/voice-interviewer';
import { runInterview, type RunResult } from './interview';
import { judgeRun, judgeTips, RULE_IDS, transcriptText, type JudgeResult, type TipJudgement } from './judge';
import { BUDGET_STOP_USD, EVIDENCE_DIR, ledgerAdd, ledgerTotal, sum } from './openai';
import { CONTEXT_RUNS, RUNS, type RunSpec } from './scenarios';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

const round = arg('round') ?? 'r1';
const only = arg('only')?.split(',');
const concurrency = Number(arg('concurrency') ?? 6);
const patch = arg('patch') ? JSON.parse(arg('patch')!) : undefined;
const minutes = arg('minutes') ? Number(arg('minutes')) : undefined;
const model = arg('model');
const outDir = path.join(EVIDENCE_DIR, 'rounds', round);
mkdirSync(outDir, { recursive: true });

function markdown(r: RunResult, j?: JudgeResult, tj?: TipJudgement): string {
  const c = r.spec.config;
  const lat = r.turns
    .slice(1)
    .map((t) => `${t.latency.speechStoppedToAudioMs ?? '-'} / ${t.latency.speechEndToAudioMs ?? '-'}`)
    .join(', ');
  const out = [
    `# ${r.spec.id} (${round})`,
    '',
    `${c.companyName} · ${c.role} · ${c.seniority ?? '-'} · ${c.interviewType} · ${c.durationMinutes} min · ${c.language} (candidate speaks ${r.spec.answerLanguage})`,
    '',
    `Model ${r.model ?? '-'} · Stop: **${r.stopReason}**${r.endInterview.called ? ` (end_interview reason=${r.endInterview.reason})` : ''} · simulated ${r.simDurationSec}s · wall ${r.wallDurationSec}s · realtime $${sum(r.usage.realtimeUsd).toFixed(3)}`,
    '',
    `Opening latency ${r.turns[0]?.latency.openingToAudioMs ?? '-'} ms · per-turn latency ms (speech_stopped→audio / speech end→audio): ${lat}`,
    '',
  ];
  if (r.findings.length) out.push('Findings:', ...r.findings.map((f) => `- ${f}`), '');
  if (r.error) out.push(`Error: ${r.error}`, '');
  out.push('## Transcript', '');
  for (const t of r.turns) {
    for (const cue of r.cues.filter((x) => x.beforeTurn === t.index))
      out.push(
        `> _clock cue **${cue.cue}** at sim ${cue.simSec}s${cue.duringCandidateSpeech ? ' (during candidate speech)' : ''}_`,
        '',
      );
    if (t.candidateIntended !== undefined) {
      out.push(`**Candidate** (intended): ${t.candidateIntended}`, '');
      out.push(`_transcribed_: ${t.candidateTranscript || '(none)'}`, '');
    }
    out.push(
      `**Interviewer**${t.clientGoodbye ? ' (goodbye requested by the client after a silent end_interview)' : ''} [sim ${t.simStartSec}s]: ${t.interviewer}`,
      '',
    );
    if (t.functionCall) out.push(`\`${t.functionCall.name}(${t.functionCall.arguments})\``, '');
  }
  if (r.coachTips?.length) {
    out.push('## Live-feedback tips (coach)', '');
    for (const t of [...r.coachTips].sort((a, b) => a.turn - b.turn)) {
      const v = tj?.tips.find((x) => x.turn === t.turn);
      out.push(
        `**Turn ${t.turn}** · first token ${t.firstTokenMs ?? '-'} ms · full ${t.totalMs ?? '-'} ms after speech end · $${t.usd.toFixed(5)}${v ? ` · judge: ${v.verdict} (${v.note})` : ''}`,
        '',
        t.text || `(empty${t.error ? `: ${t.error}` : ''})`,
        '',
      );
    }
  }
  if (j) {
    out.push('## Judge', '', '| rule | verdict | note |', '|---|---|---|');
    for (const id of RULE_IDS) out.push(`| ${id} | ${j.rules[id].verdict} | ${j.rules[id].note.replace(/\|/g, '/')} |`);
    out.push('', j.summary, '');
  }
  return out.join('\n');
}

async function one(spec: RunSpec): Promise<void> {
  const jsonPath = path.join(outDir, `${spec.id}.json`);
  let r: RunResult;
  if (flag('rejudge') && existsSync(jsonPath)) {
    r = JSON.parse(readFileSync(jsonPath, 'utf8'));
  } else {
    const spent = ledgerTotal();
    if (spent >= BUDGET_STOP_USD) {
      console.log(`[${spec.id}] skipped: budget ${spent.toFixed(2)} >= ${BUDGET_STOP_USD}`);
      return;
    }
    const dur = minutes ?? (spec.config.durationMinutes > 5 && !flag('full15') ? 5 : spec.config.durationMinutes);
    const s = { ...spec, config: { ...spec.config, durationMinutes: dur } };
    console.log(`[${spec.id}] start`);
    r = await runInterview(s, {
      sessionPatch: patch,
      model,
      maxRealtimeUsd: Number(process.env.VOICE_EVAL_MAX_RUN_USD ?? 1.5),
      log: (m) => console.log(`[${spec.id}] ${m}`),
    });
    const u = r.usage;
    ledgerAdd({ round, run: spec.id, category: 'realtime', usd: sum(u.realtimeUsd) });
    ledgerAdd({ round, run: spec.id, category: 'transcription', usd: u.transcriptionUsd });
    ledgerAdd({ round, run: spec.id, category: 'tts', usd: u.ttsUsd });
    ledgerAdd({ round, run: spec.id, category: 'candidate', usd: u.candidateUsd });
    const coachUsd = (r.coachTips ?? []).reduce((a, t) => a + t.usd, 0);
    if (coachUsd) ledgerAdd({ round, run: spec.id, category: 'coach', usd: coachUsd });
    writeFileSync(jsonPath, JSON.stringify({ ...r, transcriptForJudge: transcriptText(r) }, null, 2));
  }
  let j: JudgeResult | undefined;
  if (!flag('no-judge')) {
    try {
      j = await judgeRun(r);
      ledgerAdd({ round, run: spec.id, category: 'judge', usd: j.usd });
      writeFileSync(path.join(outDir, `${spec.id}.judge.json`), JSON.stringify(j, null, 2));
    } catch (err) {
      console.log(`[${spec.id}] judge error ${String(err)}`);
    }
  }
  let tj: TipJudgement | undefined;
  if (!flag('no-judge') && r.coachTips?.length) {
    try {
      tj = await judgeTips(r);
      ledgerAdd({ round, run: spec.id, category: 'judge', usd: tj.usd });
      writeFileSync(path.join(outDir, `${spec.id}.tips-judge.json`), JSON.stringify(tj, null, 2));
    } catch (err) {
      console.log(`[${spec.id}] tip judge error ${String(err)}`);
    }
  }
  writeFileSync(path.join(outDir, `${spec.id}.md`), markdown(r, j, tj));
  const fails = j ? RULE_IDS.filter((id) => j!.rules[id].verdict === 'fail') : [];
  console.log(
    `[${spec.id}] done stop=${r.stopReason} sim=${r.simDurationSec}s turns=${r.turns.length} rt=$${sum(r.usage.realtimeUsd).toFixed(3)} fails=${fails.join(',') || 'none'} total=$${ledgerTotal().toFixed(2)}`,
  );
}

async function main() {
  const pool = arg('set') === 'context' ? CONTEXT_RUNS : RUNS;
  const specs = pool.filter((r) => !only || only.includes(r.id));
  writeFileSync(path.join(outDir, 'prompt-sample.txt'), buildVoiceInterviewerPrompt(specs[0].config));
  if (patch) writeFileSync(path.join(outDir, 'session-patch.json'), JSON.stringify(patch));
  const queue = [...specs];
  await Promise.all(
    Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      for (let s = queue.shift(); s; s = queue.shift()) {
        try {
          await one(s);
        } catch (err) {
          console.log(`[${s.id}] failed: ${String(err)}`);
        }
      }
    }),
  );
  console.log(`ledger total $${ledgerTotal().toFixed(2)}`);
}

main();

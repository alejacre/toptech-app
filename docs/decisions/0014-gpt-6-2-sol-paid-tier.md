# ADR 0014: gpt-6.2-sol at low effort for the paid tier

- Status: Proposed
- Date: 2026-11-24
- Authors: agent + human reviewer
- Supersedes: the paid-tier model choice in [0006](0006-openai-model-tiers.md) and [0008](0008-gpt-6-luna-free-tier.md) (the free tier is unchanged)
- Superseded by: N/A

## Context

The paid tier ran `gpt-5.6-terra` ($2 in / $12 out per million tokens). Since
[ADR 0008](0008-gpt-6-luna-free-tier.md) OpenAI published `gpt-6.1-terra`
($1 / $5, 2026-10-26) and `gpt-6.2-sol` ($2 / $10, 2026-11-17). No luna newer
than `gpt-6-luna` exists. Prices were read on developers.openai.com on
2026-11-24. None of the models below has a shutdown notice.

Every candidate ran on the production contract with `scripts/model-ab/`: the
production prompt builders, the forced single tool, the production transform
and the save-shape, semantic and gate checks. The harness now has 25 cases.
Each model ran 3 repetitions in Spanish and English, 150 calls per model, at
concurrency 3, with the paid prompts (`--case-tier sonnet`). There were no API
errors, truncations or corrupt payloads.

Two cases had drifted from production and were fixed before the paid runs:
`linkedinPdfVision` sent no image since the builder moved to `hasScreenshot`,
and the salary fixture used `payPeriod: 'year'`, which production no longer
accepts. The `onboardingFollowUp` and `onboardingQuick` semantic misses below
are false positives of the language detector on short Spanish questions; every
model has some.

Effort is part of the candidate: `@low` sends `reasoning.effort: "low"`, no
suffix runs the model's default (`medium` for every model here).

## What the run measured

Totals (semantic misses are all language-detector false positives except
`gpt-6.2-sol`'s jobFit one):

| Model                | Save shape | Semantic | Gate  | Cost per call |
| -------------------- | ---------- | -------- | ----- | ------------- |
| `gpt-5.6-terra`      | 120/120    | 95/96    | 48/48 | $0.0171       |
| `gpt-6.1-terra`      | 120/120    | 93/96    | 48/48 | $0.0071       |
| `gpt-6.1-terra@low`  | 120/120    | 94/96    | 48/48 | $0.0056       |
| `gpt-6.1-terra@high` | 120/120    | 95/96    | 48/48 | $0.0105       |
| `gpt-6.2-sol`        | 119/119    | 92/95    | 48/48 | $0.0132       |
| `gpt-6.2-sol@low`    | 119/120    | 93/96    | 48/48 | $0.0108       |

`gpt-6.2-sol@low` lost one save shape (Job Fit with preferences, English,
`strengths` missing). Production re-asks on a save-shape failure, so it costs a
correction call, not a lost analysis.

p95 per call on the cases the synchronous MCP path reaches, against its 45 s
budget (concurrency 3, so an upper bound):

| Case                | 5.6-terra | 6.1-terra | 6.1-terra@low | 6.1-terra@high | 6.2-sol | 6.2-sol@low |
| ------------------- | --------- | --------- | ------------- | -------------- | ------- | ----------- |
| cvRoast             | 41.0 s    | 59.4 s    | 25.7 s        | 87.3 s         | 38.9 s  | 25.7 s      |
| cvRoastVision       | 47.4 s    | 51.4 s    | 26.2 s        | 115.5 s        | 41.7 s  | 26.0 s      |
| cvRoastScanned      | 39.3 s    | 47.7 s    | 27.6 s        | 94.2 s         | 31.6 s  | 21.7 s      |
| salary              | 23.7 s    | 20.0 s    | 19.6 s        | 36.5 s         | 23.7 s  | 20.1 s      |
| linkedinPdf         | 36.1 s    | 34.0 s    | 28.8 s        | 58.7 s         | 44.5 s  | 28.7 s      |
| linkedinPdfVision   | 32.3 s    | 40.3 s    | 28.7 s        | 68.8 s         | 42.3 s  | 34.5 s      |
| linkedinScreenshots | 34.3 s    | 34.7 s    | 33.5 s        | 62.3 s         | 37.9 s  | 33.1 s      |
| mockInterviewVoice  | 14.7 s    | 18.8 s    | 15.3 s        | 30.1 s         | 16.7 s  | 15.3 s      |
| selfMapping         | 43.1 s    | 41.7 s    | 34.2 s        | 69.1 s         | 57.8 s  | 31.4 s      |

Quality beyond the checks: `pairwise.ts`, the same case, locale and rep side by
side, judged twice with the order swapped; a side wins only when both orders
agree. The judge is never one of the two models compared. Wins / losses / ties
for the candidate:

| Comparison                               | `gpt-6.1-sol` judge, 3 reps | Claude Opus 5.5 judge, rep 1 |
| ---------------------------------------- | --------------------------- | ---------------------------- |
| `gpt-6.1-terra@low` vs `gpt-5.6-terra`   | 81 / 13 / 14                | 14 / 7 / 15                  |
| `gpt-6.2-sol@low` vs `gpt-5.6-terra`     | 90 / 8 / 10                 | 26 / 3 / 7                   |
| `gpt-6.2-sol` vs `gpt-5.6-terra`         | 87 / 12 / 9                 | not run                      |
| `gpt-6.2-sol@low` vs `gpt-6.1-terra@low` | 59 / 23 / 26                | 20 / 8 / 8                   |

The OpenAI judge leans towards its own generation: on the same pairs Claude
found `gpt-6.1-terra@low` only somewhat better than `gpt-5.6-terra`, with many
ties. Both judges rank the candidates in the same order.

Free tier, same protocol on the free prompts: `gpt-6.1-terra@low` against
`gpt-6-luna` won 51 / 28 / 29 (OpenAI judge) and 17 / 8 / 11 (Claude), at
$0.0055 per call against $0.0008, and luna won the voice interview report (4-0)
and Mi CV assists (5-1). `claude-haiku-5-5` ($0.10 / $0.50) lost save shapes,
Self Mapping role counts and a CV Roast grounding gate, and was not judged.

## Options considered

1. Keep `gpt-5.6-terra`.
2. `gpt-6.1-terra@low`: as good or better, 67% cheaper per call.
3. `gpt-6.2-sol@low`: better on both judges, 37% cheaper per call.
4. A default-effort model: `gpt-6.1-terra` and `gpt-6.2-sol` pass 45 s on CV
   Roast or Self Mapping, and `gpt-6.1-terra@high` reaches 116 s.

## Decision

Option 3. `MODELS_BY_TIER.sonnet` is `gpt-6.2-sol`, and its registry entry pins
`reasoningEffort: 'low'`, which `convex/lib/providers/openai.ts` (and
`src/lib/ai/text-completion.ts`) send as `reasoning.effort`. A model without
`reasoningEffort` sends none, so the free tier and every other call are
unchanged. `gpt-5.6-terra` stays in `MODEL_REGISTRY` as a recognised paid id
for jobs created before the switch and stale clients.

The free tier stays on `gpt-6-luna` (owner's decision, 2026-11-24): the gain is
moderate and uneven, and the low-tier model also runs the assistant, the live
voice coach and titles.

### Voice interview transcription

`gpt-4o-transcribe` shuts down on 2027-02-26. `scripts/voice-eval` ran three
5-minute interviews on each model with the production session, changing only
`audio.input.transcription.model`; the session echoed `gpt-transcribe` with the
same semantic VAD. Word error of the candidate's speech against what it said:

| Run       | `gpt-4o-transcribe` | `gpt-transcribe` |
| --------- | ------------------- | ---------------- |
| strong-es | 2.2%                | 2.3%             |
| vague-en  | 5.7%                | 4.1%             |
| vague-es  | 2.1%                | 1.1%             |

The interviewer passed 24/26 and 26/27 behaviour rules. `gpt-transcribe` lists
at $0.0045 per minute. `REALTIME_TRANSCRIPTION_MODEL` is `gpt-transcribe`.

## Consequences

### Benefits

- Better paid-tier output on both judges at about 37% less per call.
- Every MCP-reachable case drops under 35 s p95; `gpt-5.6-terra` had CV Roast
  with an image at 47 s, over the 45 s budget.
- The voice interview keeps working past 2027-02-26.

### Costs and risks

- `gpt-6.2-sol` is a week old. A provider-side change would show in `aiJobs`
  failures and correction calls; recovery is a revert plus a Convex and a
  Vercel deploy.
- Low effort trades depth for speed; the run found no gate or grounding loss,
  but three repetitions per case and locale is a small sample.
- The Claude judge saw one repetition per case and locale (36 pairs per
  comparison).

## Evidence

- Code: `src/lib/constants/ai-models.ts` (registry, `reasoningEffort`,
  `MODELS_BY_TIER`), `convex/lib/providers/openai.ts`, `convex/aiJob.ts`,
  `src/lib/voice-interview/realtime.ts`.
- Tests: `tests/unit/lib/constants/ai-models.test.ts`,
  `tests/unit/convex/aiJob-provider-seam.test.ts`,
  `tests/unit/convex/ai-cost-execute.test.ts`.
- Harness: `scripts/model-ab/` (`run.ts --case-tier`, `<model>@<effort>`,
  `pairwise.ts --a-model --b-model --max-rep`, the Claude judge) and
  `scripts/voice-eval/` (`--patch` deep merge).
- Rows and judge files are not committed because they carry full model output.

## Follow-up

- Watch paid-tier `aiJobs` failures, correction calls and cost per job for the
  first week after the deploy.
- Onboarding voice: `gpt-4o-mini-tts` (question audio) shuts down on
  2027-01-06 and `whisper-1` (dictation) on 2027-02-26; tracked separately.
- `gpt-realtime-2.1-mini` matched `gpt-realtime-2.1` on the interviewer rules
  in the 2026-10-30 voice A/B at about a third of the realtime cost; not acted on.

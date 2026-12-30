# ADR 0008: gpt-6-luna for the free tier

- Status: Proposed
- Date: 2026-10-07
- Authors: agent + human reviewer
- Supersedes: the free-tier model choice in [0006](0006-openai-model-tiers.md) (the paid tier is unchanged)
- Superseded by: N/A

## Context

[ADR 0006](0006-openai-model-tiers.md) put the free tier on `gpt-5.6-luna` and
the paid tier on `gpt-5.6-terra`. OpenAI has since published `gpt-6-luna`
($0.10 in / $0.50 out per million tokens, against $0.20 / $1.20 for
`gpt-5.6-luna`) and `gpt-6.1-sol` ($2 / $10).

Both were measured on the same production contract as 0006, with the harness in
`scripts/model-ab/`: the production prompt builders, the forced single tool, the
production transform, and the save-shape, semantic and gate checks defined
there. The harness now has seventeen cases: the retired Resume Builder gap
questions case is gone (its builder no longer exists) and the two Mi CV calls,
`resumeExtract` and `resumeAssist`, were added.

Each model ran three repetitions in Spanish and English, 102 calls per model,
at concurrency 3. There were no API errors, no truncations and no corrupt
payloads in any of the 408 calls.

Verified against the OpenAI model page: `gpt-6-luna` is a reasoning model whose
default `reasoning.effort` is `medium`, the same as `gpt-5.6-luna`; function
calling still needs the Responses API, and `temperature` / `top_p` are still
rejected unless effort is `none`. The adapter in `convex/lib/providers/openai.ts`
already sends neither, so no request change is needed.

## What the run measured

Totals. Ratios follow `scripts/model-ab/run.ts`: rows where a check does not
apply are excluded, and a CV Roast payload that fails the gate is not
shape-checked.

| Model         | Save shape | Semantic | First-pass gate | Mean cost per call |
| ------------- | ---------- | -------- | --------------- | ------------------ |
| gpt-5.6-luna  | 74/77      | 72/72    | 29/30           | $0.0018            |
| gpt-6-luna    | 77/78      | 72/72    | 30/30           | $0.0009            |
| gpt-5.6-terra | 78/78      | 71/72    | 30/30           | $0.0175            |
| gpt-6.1-sol   | 77/77      | 72/72    | 29/30           | $0.0162            |

Free tier, per case (shape · gate · p95 · cost per call; `-` means the check
does not apply):

| Case                  | gpt-5.6-luna               | gpt-6-luna                 |
| --------------------- | -------------------------- | -------------------------- |
| cvRoast               | 5/6 · 6/6 · 24.9s · $.0031 | 6/6 · 6/6 · 37.7s · $.0020 |
| cvRoastVision         | 4/5 · 5/6 · 24.4s · $.0034 | 6/6 · 6/6 · 39.8s · $.0020 |
| cvRoastScanned        | 5/6 · 6/6 · 28.3s · $.0035 | 5/6 · 6/6 · 36.0s · $.0020 |
| salary                | 6/6 · - · 18.2s · $.0017   | 6/6 · - · 21.4s · $.0008   |
| linkedinPdf           | 6/6 · - · 32.8s · $.0033   | 6/6 · - · 27.8s · $.0015   |
| linkedinPdfVision     | 6/6 · - · 22.3s · $.0033   | 6/6 · - · 26.9s · $.0016   |
| linkedinScreenshots   | 6/6 · - · 35.2s · $.0038   | 6/6 · - · 26.1s · $.0017   |
| mockInterview         | 6/6 · - · 30.9s · $.0036   | 6/6 · - · 26.2s · $.0014   |
| mockInterviewFollowUp | - · - · 3.8s · $.0004      | - · - · 4.1s · $.0002      |
| coverLetter           | 6/6 · - · 8.7s · $.0008    | 6/6 · - · 13.5s · $.0004   |
| resumeBuilder         | 6/6 · 6/6 · 13.0s · $.0017 | 6/6 · 6/6 · 15.0s · $.0008 |
| resumeExtract         | 6/6 · - · 3.2s · $.0006    | 6/6 · - · 5.3s · $.0002    |
| resumeAssist          | 6/6 · 6/6 · 2.6s · $.0003  | 6/6 · 6/6 · 8.7s · $.0001  |
| jobFit                | 6/6 · - · 7.0s · $.0006    | 6/6 · - · 7.4s · $.0003    |
| extractJob            | - · - · 5.7s · $.0002      | - · - · 2.7s · $.0001      |
| onboardingProfile     | - · - · 4.1s · $.0005      | - · - · 5.5s · $.0002      |
| onboardingFollowUp    | - · - · 3.8s · $.0003      | - · - · 4.2s · $.0001      |

Every semantic check passed for both models. `gpt-5.6-luna` lost the CV Roast
save shape three times: twice it renamed `atsScore` to a prose key, once it
emitted a sentence as a key; it also failed the CV Roast grounding gate once.
`gpt-6-luna` lost the shape once, on the scanned PDF, by emitting a sentence as a
key, which the save-shape check in the correction loop re-asks for.

Paid tier, the features the synchronous MCP path can reach (shape · gate · p95 ·
cost per call):

| Case                | gpt-5.6-terra              | gpt-6.1-sol                |
| ------------------- | -------------------------- | -------------------------- |
| cvRoast             | 6/6 · 6/6 · 39.4s · $.0333 | 6/6 · 6/6 · 59.5s · $.0316 |
| cvRoastVision       | 6/6 · 6/6 · 30.1s · $.0364 | 5/5 · 5/6 · 58.7s · $.0336 |
| cvRoastScanned      | 6/6 · 6/6 · 27.7s · $.0321 | 6/6 · 6/6 · 68.0s · $.0326 |
| salary              | 6/6 · - · 18.6s · $.0171   | 6/6 · - · 38.6s · $.0166   |
| linkedinPdf         | 6/6 · - · 25.0s · $.0262   | 6/6 · - · 50.3s · $.0256   |
| linkedinPdfVision   | 6/6 · - · 27.0s · $.0278   | 6/6 · - · 55.7s · $.0287   |
| linkedinScreenshots | 6/6 · - · 29.5s · $.0334   | 6/6 · - · 61.3s · $.0308   |
| mockInterview       | 6/6 · - · 30.8s · $.0342   | 6/6 · - · 52.1s · $.0280   |
| resumeBuilder       | 6/6 · 6/6 · 13.7s · $.0171 | 6/6 · 6/6 · 34.9s · $.0145 |

Terra's one semantic miss was a LinkedIn analysis with an image but no
`visualAnalysis`; sol's one gate miss was an unsupported "employer" claim in a
CV Roast rewrite.

Latency was measured at concurrency 3, which 0006 showed inflates wall clock
through queuing, so p95 here is an upper bound rather than a figure directly
comparable to the 45-second synchronous MCP budget (`SYNC_PER_CALL_TIMEOUT_MS`).
The comparison between models is still fair: all four ran under the same load.

## Options considered

1. Keep `gpt-5.6-luna` on the free tier.
2. Move the free tier to `gpt-6-luna`, keep the paid tier on `gpt-5.6-terra`.
3. Move the free tier to `gpt-6-luna` and the paid tier to `gpt-6.1-sol`.

## Decision

Option 2. `MODELS_BY_TIER.haiku` is `gpt-6-luna`; the paid tier stays on
`gpt-5.6-terra`. `gpt-5.6-luna` stays in `MODEL_REGISTRY` as a recognised
free-tier id so a job created before the switch, or a stale client, keeps its
tier and pricing.

Free tier: `gpt-6-luna` is equal or better on every check, holds the CV Roast
save shape where `gpt-5.6-luna` slipped, and costs about half as much per call.
Its CV Roast p95 is higher, 36 to 40 seconds against 24 to 28, but stays under
the 45-second budget even under concurrency 3, and it is faster on LinkedIn
screenshots and mock interview.

Paid tier: `gpt-6.1-sol` is rejected on latency alone. Quality is the same as
terra's and cost per call is within 10% (it writes more tokens at a lower
price), but p95 roughly doubles: 59 to 68 seconds on CV Roast, 50 to 61 on
LinkedIn, 52 on mock interview, all over the 45-second synchronous MCP budget,
which has no retry. It is not added to `MODEL_REGISTRY`.

The in-app assistant (`ASSISTANT_MODEL`) follows the free model when that work
lands on `mainline`; it is not on `mainline` yet.

## Consequences

### Benefits

- Free-tier cost per call roughly halves, from $0.0018 to $0.0009 on this mix.
- Fewer CV Roast save-shape slips on the free tier, which means fewer correction
  calls on the most-used tool.

### Costs and risks

- CV Roast p95 on the free tier moves closer to the 45-second synchronous MCP
  budget. Under real concurrency 1 it should be lower than measured here, but it
  has not been measured at concurrency 1 beyond a single smoke call, which took
  34.9 seconds.
- Three repetitions per case and locale is a smaller sample than 0006's depth
  phase; the gated features were 30 of 30, which does not rule out a lower true
  rate.
- Recovery is a revert plus a Convex and a Vercel deploy, as in 0006.

## Evidence

- Code: `src/lib/constants/ai-models.ts` (registry and `MODELS_BY_TIER`),
  `convex/lib/providers/openai.ts` (unchanged adapter).
- Harness: `scripts/model-ab/` (`cases.ts` for the seventeen cases, `run.ts` for
  scoring, `providers.ts` for prices).
- Rows: `.tmp/model-ab/free-esen-1791386538356.json` (`gpt-5.6-luna`,
  `gpt-6-luna`) and `.tmp/model-ab/paid-esen-1791387041280.json`
  (`gpt-5.6-terra`, `gpt-6.1-sol`), not committed because they carry full model
  output.
- OpenAI model page for `gpt-6-luna` and the GPT-6 migration guide (default
  reasoning effort, Responses requirement for tools, unsupported sampling
  parameters).

## Follow-up

- Watch CV Roast latency and `aiJobs` failures on the free tier for the first
  week; re-measure CV Roast p95 at concurrency 1 if MCP timeouts appear.
- Switch `ASSISTANT_MODEL` to `gpt-6-luna` on the assistant branch before it
  merges.

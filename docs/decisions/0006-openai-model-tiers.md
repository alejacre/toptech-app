# ADR 0006: OpenAI models for both AI tiers

- Status: Accepted
- Date: 2026-09-02
- Implemented: 2026-09-03 (both tiers live on OpenAI, Anthropic removed)
- Authors: agent + human reviewer
- Supersedes: N/A
- Superseded by: [0008](0008-gpt-6-luna-free-tier.md) for the free-tier model only; the paid-tier decision stands

## Context

Thirteen distinct large-language-model calls power the career tools. Until this
decision they all ran on Anthropic: `claude-haiku-4-5-20251001` for the free tier
and `claude-sonnet-5` for the paid tier, chosen per user by `modelTier` in
`resolveModelForUser`.

The candidates were measured on the production contract, not on a benchmark:
the same prompt builders from `src/lib/ai/client.ts`, the same forced single
tool, the same transform between tool payload and save, and the same gates that
decide whether a user receives an analysis. Scoring has three levels, because
only four of the thirteen calls have a semantic gate:

| Level    | What it means                                                                                                                                                                                   |
| -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| shape    | Passes the Convex validator of that feature's save mutation, checked after the production transform. A payload that fails here loses the analysis after the job has already reported success.   |
| semantic | Feature-specific assertion where shape is silent: salary range ordering, `visualAnalysis` only when images were sent, absent job-posting fields staying null.                                   |
| gate     | The production semantic gate, first pass. Production allows extra full calls with a correction hint, so a first-pass failure is a cost in money and latency rather than a user-visible failure. |

Corruption is excluded from quality: the bench detects a pseudo-XML tool
payload with `hasCorruptToolInput` and counts it as a retry cost like truncation.
Production no longer checks for it (2026-11-25): the pseudo-XML payload was a
failure mode of the earlier provider, and OpenAI tool calls return JSON.

## What the sweep measured

509 calls across four phases, all sixteen cases on the final harness, $11.21
total. Rows excluded from quality: transport and quota errors, and payloads the
production corruption guard would have re-rolled.

| Model            | Calls | Save shape | Semantic | First-pass gate | Corrupt | Cost per call |
| ---------------- | ----- | ---------- | -------- | --------------- | ------- | ------------- |
| claude-haiku-4-5 | 48    | 16/18      | 25/27    | 6/12            | 0       | $0.0082       |
| gpt-5.6-luna     | 131   | 97/99      | 65/77    | 37/45           | 0       | $0.0024       |
| claude-sonnet-5  | 48    | 29/30      | 32/33    | 12/12           | 3       | $0.0297       |
| gpt-5.6-terra    | 141   | 118/118    | 83/86    | 47/47           | 0       | $0.0219       |
| gpt-5.6-sol      | 141   | 118/118    | 89/89    | 44/46           | 0       | $0.0424       |

`claude-haiku-4-5` has nine unusable calls: the three LinkedIn cases cannot run
at all. Its 6/12 gate is CV Roast, which it fails on every text and image
attempt and passes only on the scanned PDF, where the grounding checks are
skipped for want of a source. That is the incumbent free tier.

Depth phase, ten repetitions on the gated features:

| Model         | CV Roast | Resume Builder | Mock interview |
| ------------- | -------- | -------------- | -------------- |
| gpt-5.6-luna  | 8/10     | 7/10           | not run        |
| gpt-5.6-terra | 10/10    | 10/10          | 10/10 semantic |
| gpt-5.6-sol   | 10/10    | 8/10           | 10/10 semantic |

Latency p95 at concurrency 1, the only figure comparable to the 45-second
synchronous MCP budget, which has no retry:

| Feature       | luna  | terra | sol   |
| ------------- | ----- | ----- | ----- |
| salary        | 22.4s | 29.1s | 26.2s |
| linkedinPdf   | 42.6s | 33.4s | 34.6s |
| coverLetter   | 7.0s  | 9.9s  | 13.6s |
| jobFit        | 5.3s  | 8.5s  | 7.4s  |
| mockInterview | 28.7s | 39.8s | 43.8s |

Every earlier latency reading was inflated by queuing: mock interview measured
131 seconds at concurrency 3 and 39.8 at concurrency 1.

Locales are uniform. Shape was clean in every locale for every OpenAI model, and
the only non-Spanish semantic failure was the invented visual analysis discussed
below.

## Defects the sweep found

1. **LinkedIn Analysis cannot run on the Haiku tier.** Anthropic rejects
   `LINKEDIN_TOOL` with `400 The compiled grammar is too large` on
   `claude-haiku-4-5`, in every `tool_choice` mode, and accepts the identical
   tool on `claude-sonnet-5`. Removing `strict` clears it. A 400 is not retryable, so the job
   fails outright.
2. **Mock interview analysis is corrupted on every first attempt on Sonnet 5.**
   Three of three calls returned the tool payload as pseudo-XML. The retry
   loop re-rolls once; a second corrupt roll fails with `MALFORMED_TOOL_OUTPUT`. Both OpenAI models were clean across 20 calls.
3. **Mock interview analysis returns an unsavable shape on Haiku.** Two of three
   payloads flattened `relevance`, `depth`, `examples` and `feedback` to the top
   level instead of nesting them under `contentAnalysis`. Nothing repairs that
   path: the job reports success and the save mutation rejects it.
4. **A LinkedIn analysis with no image still got a visual verdict.** On the
   text-only case `gpt-5.6-luna` scored a banner and a photo it never saw three
   times out of three and `gpt-5.6-terra` once out of three. Sonnet 5 avoids it
   only because grammar-constrained sampling is on, which cannot be used on
   OpenAI. Fixed deterministically ahead of the migration: the sanitizer now
   requires the caller to state whether an image was sent.
5. **Job Fit can lose a required field on any model.** Sonnet 5 dropped four
   required fields on one call and luna dropped `strengths` on another. That path
   has no sanitizer and no gate, so the save mutation is the only thing standing
   between a model slip and a lost analysis.

Defects 1 and 3 disappear when the free tier stops using Haiku, and defect 2
when the paid tier stops using Sonnet 5. Defect 5 argues for wiring the
save-shape check into the retry loop, which the migration will do.

## Options considered

1. Keep Anthropic on both tiers.
2. Move both tiers to OpenAI: `gpt-5.6-luna` free, `gpt-5.6-terra` paid.
3. Move both tiers to OpenAI with `gpt-5.6-sol` on the paid tier.

## Decision

Option 2. The free tier runs `gpt-5.6-luna` and the paid tier runs
`gpt-5.6-terra`, with no Anthropic fallback.

Free tier: luna is not a compromise, it is a repair. The incumbent fails CV Roast
grounding on every scoreable attempt and cannot run LinkedIn Analysis at all,
while luna passes CV Roast 8 of 10 and every LinkedIn route, at a third of the
cost per call.

Paid tier, evaluated in the order the plan set:

1. No disqualifier applies to terra. Save shape is 118 of 118, no first-pass rate
   is worse than the incumbent's, no locale is materially worse than Spanish,
   nothing truncated, and p95 stays under 45 seconds on every feature the
   synchronous MCP path can reach.
2. Weighted by use, the gated features that matter most are CV Roast and Resume
   Builder, where terra is 20 of 20 and sol is 18 of 20.
3. Tie-breaks all point the same way: terra averages 0.05 invariant violations on
   Resume Builder against sol's 1.2, costs half as much per call, and keeps four
   seconds more headroom on the tightest synchronous feature where sol has almost
   none.
4. Statistical honesty rule: at ten repetitions terra's 95% Wilson lower bound of
   0.84 does not clear sol's point estimate of 0.90, so the two are not separated
   and the cheaper model wins. Both routes end at terra.

Sol is not rejected on quality. It was never behind on quality; it is behind on
price, latency headroom, and Resume Builder grounding, and the bar is the
incumbent's rate rather than perfection.

## Consequences

### Benefits

- CV Roast stops failing its own grounding gate on the free tier, which today
  means retries on the most expensive tool or an outright failure.
- LinkedIn Analysis becomes reachable for the Basic and follow-up plans.
- Mock interview analysis stops paying a guaranteed re-roll on the paid tier.
- Cost per call falls from $0.0082 to $0.0024 on the free tier and from $0.0297
  to $0.0219 on the paid tier, before counting the retries the incumbents need.

### Costs and risks

- No fallback means recovery is a revert plus a Convex and a Vercel deploy.
- `strict` cannot be carried to OpenAI, which requires every property to be
  required while CV Roast has four optional ones. Grammar-constrained sampling
  goes away, so the save-shape check must move into the retry loop to replace it.
- Latency is not better. Mock interview is close to the synchronous budget on
  terra, at 39.8 seconds against 45, and that path has no retry.
- Only Claude has read the prompts of the other twelve calls. Shape and semantic
  scoring catches a payload that breaks; it does not catch one that merely reads
  worse, so the week after the migration needs attention on feedback and errors.

## Evidence

- Harness: `scripts/model-ab/` (`cases.ts` for the sixteen cases, `run.ts` for
  scoring); the save-shape walker is `convex/lib/convexShape.ts`, shared with
  the production correction loop.
- Save-shape validators extracted without behaviour change:
  `convex/lib/aiOutputValidators.ts`.
- Tests: `tests/unit/lib/ai/convex-shape.test.ts` proves the walker agrees with
  a real schema-checked `mockInterviews` insert (the per-feature `save`
  mutations were removed when `completeJob` began persisting results);
  `tests/unit/convex/aiJob-image-storage.test.ts` covers screenshot rehydration
  from Convex Storage.
- Rows: one JSON file per run under `.tmp/model-ab/`, not committed because they
  carry full model output. `scripts/model-ab/aggregate.ts` names the seven runs
  behind every number here and reproduces the tables.
- Plan-to-tier mapping in
  `convex/lib/billingHelpers.ts`.

## Implementation

In this order:

1. Provider seam under `executeAiCall` (`convex/lib/providers/`), model registry
   keyed by id (`src/lib/constants/ai-models.ts`), and the tier clamp rewritten as
   a tier comparison with its first tests.
2. Save-shape check inside the correction loop (`convex/lib/convexShape.ts`), the
   replacement for grammar-constrained sampling.
3. Session titles off the SDK; dead token accounting and the unread `ai.*` admin
   settings deleted.
4. Free tier to `gpt-5.6-luna`, then paid tier to `gpt-5.6-terra`, then the SDK,
   the adapter and `ANTHROPIC_API_KEY` removed from every production environment.

A lint rule and `tests/unit/lib/ai/no-anthropic-sdk.test.ts` keep the dependency
out. The A/B harness alone still reaches Claude, over plain `fetch`, as the
baseline to compare against.

## Follow-up

- LinkedIn is the one feature whose save shape is not checked inside
  `executeAiCall`, because its sanitizer runs in the caller. Moving that transform
  server-side would close the gap.
- Mock interview p95 on terra is 39.8 s against the 45 s synchronous MCP budget.
  If it drifts, that path needs either a smaller prompt or an asynchronous job.

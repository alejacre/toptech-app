# Model A/B harness

Compares candidate models against the ones in production **on the production
contract**: the same prompts from `src/lib/ai/client.ts`, the same forced single
tool, the same transform between tool payload and save, and the same checks that
decide whether a user gets their analysis.

```bash
bun scripts/model-ab/run.ts                                   # free tier, es, all cases
bun scripts/model-ab/run.ts --tier paid --reps 10
bun scripts/model-ab/run.ts --models gpt-5.6-sol --features cvRoast
bun scripts/model-ab/run.ts --locale es,en,fr,it --concurrency 3
```

Keys come from `.env.local`, falling back to `bunx convex env get`. Rows land in
`.tmp/model-ab/<tier>-<locales>-<timestamp>.json`.

- `<model>@<effort>` (for example `gpt-6.1-terra@low`) sends `reasoning.effort`
  and scores that effort as its own model; without the suffix the model runs
  its default effort, as production does.
- `--case-tier sonnet|haiku` builds every model's cases as that tier gets them.
  Use it for a candidate that is not in `MODEL_REGISTRY` yet, which would
  otherwise resolve to the free tier and get the free CV Roast prompt.
- From a worktree, `MODEL_AB_CHECKOUT=../..` reads the keys the way the main
  checkout would (its `.env.local`, then its Convex project) without copying them.

Blind pairwise quality, two models from one or two run files:

```bash
bun scripts/model-ab/pairwise.ts --dir .tmp/model-ab --a run.json --b run.json \
  --a-model gpt-5.6-terra --b-model gpt-6.2-sol@low --model gpt-6.1-sol
# second opinion from another model family on rep 1 only
bun scripts/model-ab/pairwise.ts ... --model claude-opus-5-5 --max-rep 1
```

The judge should be neither of the two models compared. A judge from the same
family as one side leans towards it: on 2026-11-24 `gpt-6.1-sol` scored
`gpt-6.1-terra@low` over `gpt-5.6-terra` 81-13, Claude Opus 5.5 14-7 with 15 ties.

## What gets scored

Three tiers, because only five of the fourteen LLM calls have a semantic gate:

| Column       | Meaning                                                                                                                                                                                                                                                                                                               |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tool`       | A parseable forced tool call came back at all.                                                                                                                                                                                                                                                                        |
| `shape`      | The payload passes the Convex validator of that feature's save mutation, checked **after** the production transform (sanitizer, normalizer or gate). This is the floor: a payload that fails here loses the user's analysis after the job already reported success, and nine calls have nothing else protecting them. |
| `semantic`   | A cheap feature-specific assertion where shape says nothing: salary range ordering, `visualAnalysis` present only when images were sent, `extractJob` keeping absent fields null, voice-interview feedback scoring every question.                                                                                    |
| `gate`       | The production semantic gate, first pass. Production allows extra full calls with a correction hint, so its effective rate is higher; first pass is the fair comparison because retries cost money and latency.                                                                                                       |
| `raw`        | Invariant hits on the **unsanitized** payload: how much repair the model imposed even when the transform rescued it.                                                                                                                                                                                                  |
| `TRUNCATION` | The model hit the output ceiling. Production doubles `max_tokens` and retries once.                                                                                                                                                                                                                                   |
| `API err`    | 429/529/quota. Never scored as a quality failure.                                                                                                                                                                                                                                                                     |

## Cases

Twenty-seven cases cover the LLM calls: `cvRoast` five ways (text, page image,
image-only scanned PDF, an English CV at `honest`, a career changer at `savage`, so
a prompt A/B is not one CV at one tone) and `linkedin` three ways (PDF text, PDF plus one
screenshot, screenshots only). `selfMapping` runs twice: the first map, and a recompute
after two discards whose semantic check is that exactly two new roles come back.
Its raw violations count titles and keywords the daily offers cannot match
literally. `generate-title` is deliberately absent: it is a
plain-text completion with no tool, its output is cosmetic, and it already
returns null on any error.

## Reading latency

`p95` is wall clock, so it is inflated by `--concurrency`. Use
`--concurrency 1` for any latency number that will be compared against a
production budget, in particular the 45 s ceiling on the synchronous MCP path
(`SYNC_PER_CALL_TIMEOUT_MS`), which has no retry budget.

## Fixtures

`fixtures.ts` holds one synthetic input per feature, all built on the same
invented persona so results are comparable across features. No real person,
employer, or contact detail, ever.

Images are **generated, not collected**: `images/*.html` are synthetic sources
rasterized by `bun scripts/model-ab/images/render.ts` into
`tests/fixtures/images/`, at JPEG quality 80 to match
`canvas.toDataURL('image/jpeg', 0.8)` in the production PDF parser. The LinkedIn
avatar is an abstract shape, never a face. The HTML sources stay committed next
to the JPEGs so the fixtures are auditable and regenerable.

The harness sends screenshot-mode images inline, which is the state production
reaches after `processJob` hydrates them from Convex Storage. That covers the
model half of the path; the storage half is covered by a convex-test case.

## Adding a case

Add an entry to `buildCases()` in `cases.ts` with the production builder, the
save-shape validator, the production transform (`prepare`), and any semantic
assertion. Keep `prepareIsGate: true` only when that transform is the real gate,
so a throw is reported as a gate failure rather than a harness error.

## Adding a provider

`providers.ts` holds one adapter per vendor, both taking the same `AiJobParams`.
The Anthropic one exists only here: the product has no Anthropic dependency, but a
bench without the model you left has no baseline.
The OpenAI adapter's comments list every difference a production adapter must carry.

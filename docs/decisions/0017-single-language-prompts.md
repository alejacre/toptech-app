# ADR 0017: One English instruction set per AI prompt, locale data kept small

- Status: Proposed
- Date: 2026-12-05
- Authors: agent + human reviewer
- Supersedes: N/A
- Superseded by: N/A

## Context

Most AI system prompts in `src/lib/ai/prompts/` were written four times, once per
locale (es, en, fr, it). The copies drifted: in CV Roast, fr and it had lost the
career-changer rules while es and en had never had the scanned-PDF caveats, the
"no complex tables" ATS criterion or the format rules that fr and it carried;
earlier, fr had lost the anti-fabrication, date and quickWins rules altogether.
Every rule change had to be made four times. `salary-prompts.ts` already ran one
English prompt plus a response-language line.

The risk of collapsing the copies is output quality in the user's language, in
particular the analysis drifting into the language of the CV or the posting.

## Options considered

1. Keep four translated copies and guard them with parity tests (status quo).
2. One English instruction set per prompt, with what genuinely differs per locale
   (output-language lines, voice and tone per level, product and section names the
   user reads, example phrasing in the user's language, fallback sentences) kept as
   a small per-locale record.
3. Generate the translations at build time from the English source.

## Decision

Option 2, decided per feature and per locale by the blind pairwise A/B in
`scripts/model-ab` on both production models (`gpt-6-luna` free,
`gpt-6.2-sol@low` paid). At most two prompt iterations per feature.

**Criterion.** A locale ships the canonical prompt only if no slice favours the
old prompt beyond noise: a two-sided sign test on the decided pairs with p < 0.05,
on `locale|model` and `case|locale` slices. `case|locale|model` slices have at most
4 decided pairs, where the smallest possible p is 0.125, so they cannot trip this
rule; they are reported for diagnosis only.

Secondary rule, applied per `feature|locale|model` (all cases of one feature
pooled): if that slice favours the old prompt in both rounds, the locale keeps the
old prompt for that feature even below p < 0.05. It decided the three French
fallbacks:

| feature\|locale\|model | Round 1 | Round 2 |
| ---------------------- | ------- | ------- |
| LinkedIn\|fr\|sol      | 0-5-1   | 0-4-2   |
| Job Fit\|fr\|sol       | 1-3-2   | 0-5-1   |
| Onboarding\|fr\|luna   | 0-3-1   | 0-2-2   |

A locale that keeps the old prompt keeps it byte-identical, pinned by hash in
`tests/unit/lib/ai/prompts/prompt-legacy-pins.test.ts`.

| Feature    | File                    | Canonical in   | Old prompt kept |
| ---------- | ----------------------- | -------------- | --------------- |
| CV Roast   | `cv-roast-prompts.ts`   | es, en, fr, it | none            |
| LinkedIn   | `linkedin-prompts.ts`   | es, en, it     | fr              |
| Job Fit    | `job-fit-prompts.ts`    | es, en, it     | fr              |
| Onboarding | `onboarding-prompts.ts` | es, en, it     | fr              |

What made the canonical prompts hold:

- The output-language line comes first and the user message ends with a reminder,
  both in the user's language (the CV Roast codec reads the locale from that line).
- An explicit English rule to write in `<language>` even when the input is in
  another language. Without it the free model wrote fr/it onboarding questions in
  the user's Spanish.
- Today's date is used only to classify CV and profile dates and is never quoted:
  quoting it ("au 5 décembre 2026") was the most cited reason for losing in fr/it.
- CV Roast keeps each level's old tone per locale: es/en as before ("DESTROY this
  CV… Make it viral" at savage), fr/it the milder old meaning ("hard but fair",
  "stay respectful", no "viral").
- CV Roast on scans does not judge layout, typography or colours.

## Evidence

All runs on the production contract (`run.ts --save-output`), es/en/fr/it, judged
blind with `pairwise.ts` (judge `gpt-5.6-terra`, each pair in both orders, a side
wins only when both orders agree). Tallies are `new-old-tie`. No run had API errors
or truncations.

### CV Roast (final, `pairwise-cvroast-r3.json`)

Five cases, three synthetic CVs: `cvRoast` and `cvRoastVision` (Data Analyst CV,
`brutal`, text and page image), `cvRoastScanned` (same CV as an image-only scan),
`cvRoastEnHonest` (English backend CV, `honest`, English posting),
`cvRoastChangerSavage` (Spanish hospitality to Customer Success, `savage`, no
posting). 4 reps per case, locale and model; 160 pairs.

| Slice | luna   | sol    | Both                 |
| ----- | ------ | ------ | -------------------- |
| en    | 11-3-6 | 9-3-8  | 20-6-14              |
| es    | 9-1-10 | 12-1-7 | 21-2-17              |
| fr    | 9-8-3  | 13-4-3 | 22-12-6              |
| it    | 7-7-6  | 6-5-9  | 13-12-15             |
| Total |        |        | 76-32-52 (p < 0.001) |

| Case                 | en    | es    | fr    | it    |
| -------------------- | ----- | ----- | ----- | ----- |
| cvRoast              | 4-0-4 | 3-1-4 | 3-4-1 | 2-3-3 |
| cvRoastVision        | 4-1-3 | 5-0-3 | 6-2-0 | 1-5-2 |
| cvRoastScanned       | 8-0-0 | 7-0-1 | 6-1-1 | 7-0-1 |
| cvRoastEnHonest      | 2-5-1 | 6-0-2 | 3-3-2 | 3-3-2 |
| cvRoastChangerSavage | 2-0-6 | 0-1-7 | 4-2-2 | 0-1-7 |

Slices favouring the old prompt: `cvRoastVision|it` 1-5 (p = 0.22),
`cvRoastEnHonest|en` 2-5 (p = 0.45), `cvRoast|fr` 3-4, `cvRoast|it` 2-3, and
`case|locale|model` slices of at most 0-3 (p ≥ 0.25). None reaches p < 0.05.

The first candidate of this round (restored content, before the date and scan
rules) lost it 7-19 (p = 0.03; `it|sol` 1-9, `cvRoastScanned|it` 0-6), which is
why the second exists. The pilot before the review (2 cases, one CV, `brutal`
only) is superseded by this round.

Both candidates of this round and the confirmation below are compared against
the same old-prompt run (`oldr-free-esenfrit-1796451269693.json`), so the old side
is not independent across them: a lucky or unlucky old run shifts all three.

**Confirmation after the last edits** (Italian gentle tone, restored role
paragraph and no-image note; `pairwise-cvroast-r4.json`): the touched no-image text
path, `cvRoast` and `cvRoastEnHonest`, 4 locales, both models, 4 reps, 64 pairs:
24-20-20 (p = 0.65); en 5-6-5, es 8-4-4, fr 9-5-2, it 2-5-9 (p = 0.45). No slice
favouring the old prompt reaches p < 0.05. The free model returned two malformed
payloads (keys `méthodologyScores` and `},{`, 2 of 32) that fail the save shape,
against none in the previous round on these cases. No fixture runs `gentle`, so
the Italian gentle tone is covered by a unit test only, not by the A/B.

### LinkedIn, Job Fit, Onboarding (`pairwise-batch2-r2.json`, second candidate)

Cases: LinkedIn `linkedinPdf`, `linkedinPdfVision`, `linkedinScreenshots`; Job Fit
`jobFit`, `jobFitNoCv`, `jobFitWithPrefs`; Onboarding `onboardingProfile`,
`onboardingQuick`. 2 reps.

| Feature    | Model | en    | es    | fr        | it    |
| ---------- | ----- | ----- | ----- | --------- | ----- |
| LinkedIn   | luna  | 2-1-3 | 4-0-2 | 4-0-2     | 4-0-2 |
| LinkedIn   | sol   | 4-0-2 | 2-2-2 | **0-4-2** | 3-1-2 |
| Job Fit    | luna  | 2-2-2 | 3-2-1 | 3-2-1     | 1-1-4 |
| Job Fit    | sol   | 3-0-3 | 3-1-2 | **0-5-1** | 3-0-3 |
| Onboarding | luna  | 2-1-1 | 2-1-1 | **0-2-2** | 1-2-1 |
| Onboarding | sol   | 1-0-3 | 2-1-1 | **0-2-2** | 3-0-1 |

The first candidate lost fr in all three features (LinkedIn 2-8, Job Fit 2-6,
Onboarding 0-3) and LinkedIn it (1-6). `onboardingFollowUp` has no judge context: a
stop-word language check found 3 of 8 fr/it free-model runs in Spanish with the
first candidate and none with the second.

### Language drift on the free model (open risk)

Share of runs whose analysis fields are mostly not in the user's language
(stop-word share under 0.3), fr and it, `gpt-6-luna`, CV Roast final round: old
9 of 80, new 15 of 80 (Fisher p ≈ 0.27). Concentrated in Spanish CVs
(`cvRoastChangerSavage`, `cvRoastVision|it`). The paid model never drifted.

### Spend

| Round                               | Generation      | Judge           |
| ----------------------------------- | --------------- | --------------- |
| Before review (pilot, batch 2 x 2)  | 528 calls $3.96 | 606 calls $5.67 |
| CV Roast re-run (old, 2 candidates) | 480 calls $6.02 | 496 calls $5.60 |
| CV Roast confirmation               | 64 calls $0.78  | 118 calls $1.28 |
| Total                               | 1,072 calls     | 1,220 calls     |

$23.31 in total, $13.68 for the review re-runs. Run and judge files are not committed
(model output on synthetic fixtures only).

- Code: the four prompt files above; `scripts/model-ab/pairwise.ts` tallies by
  `locale`, `locale|model`, `case|locale` and `case|locale|model`; two CV fixtures
  and cases in `scripts/model-ab/{fixtures,cases,judge}.ts`.
- Tests: `prompt-parity.test.ts` masks each locale's data and requires identical
  instructions in every canonical locale, the same CV Roast user prompt bar the
  closing line and per-level intensity, the restored CV Roast content in every
  locale, and the same tool schema; `prompt-legacy-pins.test.ts` pins LinkedIn,
  Job Fit and onboarding fr by SHA-256.

## Consequences

### Benefits

- 1,968 lines of prompts become 1,266 (CV Roast 1,154 to 548, LinkedIn 355 to 320,
  Job Fit 208 to 182, Onboarding 251 to 216).
- CV Roast now states in every locale what only some translations had.
- The parity tests catch any instruction that differs between canonical locales.

### Costs and risks

- French LinkedIn, Job Fit and Onboarding are still hand-kept copies.
- Free-model language drift in fr/it CV Roast is not proven worse but trends worse.
- `cvRoastChangerSavage` is mostly ties: the production gate rejects 26 of 32
  outputs with the new prompt and 28 of 32 with the old as
  `unsupported-source-claim: employer` after its own
  normalization, though the raw rewrites pass the source-claim checker (for example
  "Responsable de sala con 8 años en hostelería. Gestiono reservas y quejas de
  clientes con CoverManager…"). Same for both prompts; to be filed separately.

### Content intentionally dropped

No instruction from the old prompts is dropped; these were restored in every
locale in canonical wording:

- fr/it "## Ton rôle / Il tuo ruolo": "You analyse the CVs of tech professionals
  and give detailed, actionable feedback: you know what recruiters really look
  for, and you get straight to the point." (The heading itself is gone; the
  paragraph follows the opening line.)
- fr no-image "Note que tu ne peux pas évaluer la mise en page visuelle sans
  image": "Where layout matters for this CV, say that the visual layout cannot be
  evaluated without an image."

Reworded on purpose: the old fr/it scanned note said the text "was extracted by
OCR", which production does not do (a scanned CV is sent only as an image); it now
says to flag scan quality and treat unreadable parts as uncertain. The CV Roast
legacy module was removed once no locale used it.

## Follow-up

- File the CV Roast gate false positive above with a fixture.
- Retry French LinkedIn, Job Fit and Onboarding with more reps before keeping the copies.
- Free-model language drift in fr/it CV Roast goes to a tracking issue; a
  160-run sample per variant would settle whether 15 vs 9 is real.
- Not attempted: `mock-interview/company-context.ts` (4 x ~308 lines). Its main
  consumer is the realtime voice interviewer, which the harness cannot run.

# ADR 0018: Bounded prep-checklist reads, prep-link table later

- Status: Proposed
- Date: 2026-12-05
- Authors: agent + human reviewer
- Supersedes: N/A
- Superseded by: N/A

## Context

The prep checklist of an application (CV Roast, cover letter, salary, mock
interview, resume) is ticked by any row of a prep table (`PREP_TABLES` in
`convex/lib/tables.ts`: `cvRoasts`, `salaryAnalyses`, `coverLetters`,
`generatedResumes`, `resumeDocuments`, `mockInterviews`) linked to it through
`jobApplicationId`.

`loadPrepIndex` (`convex/lib/preparation.ts`) built the checklist by reading
every row of the user in all six tables (`by_user(...).collect()`), full
documents included (CV Roast analyses, letters, resumes). It ran for
`jobSearch.getHome` and the planners, `assistant`, `jobApplications.getMyJobsWithPrep`
and `achievements.checkAndAward`. Two costs follow:

- Bandwidth grows with the user's whole history, not with the applications on
  screen: a user with 60 roasts, most unlinked, reads all 60 on every home
  render.
- Every new prep row of the user, linked or not, re-runs those queries,
  because they read the whole `by_user` range.

Rows are linked at insert, by `jobSearch` (patch on link) and unlinked by the
application-delete cascade (`lib/jobApplicationLinks.ts`) and
`dataMaintenance`. Every table already has a `by_jobApp` index.

## Options considered

1. Probe per application: for each application on screen and each prep table,
   `by_jobApp(jobId).first()`. No schema change, no backfill. Cost is
   applications x 6 index probes, each reading at most one row; it only reads
   rows linked to those applications, so unrelated prep rows no longer re-run
   the query. Unbounded for long lists (`getMyJobsWithPrep` reads every
   application; `checkAndAward` runs inside every feature save).
2. A small `jobPrepLinks` table (`userId`, `jobApplicationId`, `step`, unique
   per triple) written by every place that links or unlinks a prep row, with a
   backfill from the six tables (dry run by default). The checklist becomes
   one `by_user` read of tiny rows, whatever the list length. Needs every
   writer (inserts in each tool, `jobSearch` linking, the delete cascade,
   `dataMaintenance`, account erasure) to keep it in step, and a backfill
   before reads switch over.
3. Keep the scan and denormalise nothing.

## Decision

Option 1 now, for lists up to `PREP_PROBE_MAX_JOBS` (50, the size the home,
the assistant and the job-search planners read): `loadPrepStepsByJob` probes
per application and falls back to the `by_user` scan for longer lists.
`countFullyPreparedJobs` and `checkAndAward` keep the scan (it is
O(user rows), never jobs x tables, inside every save).

Option 2 is the design for the unbounded paths (`getMyJobsWithPrep` past 50
applications, `checkAndAward`). It is not done in this change: it touches
every prep writer and needs a backfill, which is more than a performance
follow-up should carry. It follows the expand pattern when it is done:

1. Add `jobPrepLinks` and write it alongside every link and unlink (a helper
   in `lib/jobApplicationLinks.ts` beside `CASCADE`, so a new prep table
   cannot skip it); a test that every `PREP_TABLES` writer goes through it.
2. Backfill per user in bounded batches (`internalMutation`, `dryRun: true`
   by default, reporting the rows it would write), then a check that compares
   the table with the scan for a sample of users.
3. Switch `loadPrepIndex` to read `jobPrepLinks`; keep the scan as the
   fallback until the check is clean in prod. Nothing is deleted.

## Consequences

### Benefits

- The home and the assistant read at most 300 small index probes and only
  the rows linked to the 50 applications they show; unrelated prep rows of
  the user no longer re-run them.
- No schema change, no backfill, no new writer to keep in step.

### Costs and risks

- More index calls for a light user with many applications and few prep rows
  (300 empty probes instead of 6 short scans). Bandwidth stays bounded.
- A probe reads the first linked row; writers guarantee it is the user's
  (`loadPrepStepsForJob` checks it), the scan read only the user's own rows.
- `getMyJobsWithPrep` past 50 applications and `checkAndAward` still scan.

## Evidence

- Code: `convex/lib/preparation.ts` (`loadPrepStepsByJob`, `PREP_PROBE_MAX_JOBS`).
- Tests: `tests/unit/convex/preparation.test.ts` (`loadPrepStepsByJob`: at most
  one row per application and table; agrees with the scan; scan past the bound).

## Follow-up

- Option 2 (`jobPrepLinks`, backfill with dry run, switch reads) when the
  dashboard list or `checkAndAward` shows up in Convex function costs.

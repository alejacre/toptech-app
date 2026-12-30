# ADR 0016: Job application text in its own table

- Status: Proposed
- Date: 2026-12-05
- Authors: agent + human reviewer
- Supersedes: N/A
- Superseded by: N/A

## Context

Convex returns whole documents: a query that only needs `status` or `createdAt`
still reads every field of the row. `jobApplications` holds two large
free-text fields, `jobDescription` (up to 20,000 characters) and `notes` (up to
10,000), `JOB_APPLICATION_TEXT_LIMITS` in `convex/lib/jobApplicationValidation.ts`.
The reactive queries that list, count or plan over applications read them all:

- `jobSearch.getHome` reads up to 2,000 applications to count them, and re-runs
  on every change to any of them.
- `jobApplications.getMyOpenCount` (the sidebar badge) and
  `getMyJobsWithPrep` (/applications) read every application.
- `assistant.getMyState` and `voiceInterviews.getInterviewContext` read up to
  50 and only need to know whether a description exists.

At the limits, 2,000 applications of 30,000 characters each are about 60 MB,
far above the 16 MiB a Convex transaction may read, so the home and the badge
would start failing for a heavy user, and every edit makes them re-read the text.

## Options considered

1. Keep the text on `jobApplications` and lower the limits. Breaks pasted job
   ads and long notes; the documents stay large.
2. A details table, one row per application, read only where the text is shown
   (expand/contract migration). Lists read small documents once the legacy
   fields are gone.
3. Store the text as a file in Convex storage. Needs storage reads for every
   editor and the export, and a blob lifecycle; no gain over option 2.

## Decision

Option 2. `jobApplicationDetails` { `userId`, `jobApplicationId`,
`jobDescription?`, `notes?`, `updatedAt` }, indexed by
`[jobApplicationId, userId]` (the owner-scoped lookup) and by `userId`
(erasure and export), no row for an application without text. `jobApplications` gains
`hasJobDescription` so lists can say whether a description exists without
reading it.

- Writes: the one write path (`convex/lib/jobApplicationWrite.ts`) upserts the
  details row on create and on any change that names `jobDescription` or
  `notes`, through `convex/lib/jobApplicationDetails.ts`. While the runtime
  setting `jobApplications.stopWritingLegacyDetailFields` is off (default) it
  also writes the legacy fields (dual write); once on, it clears them on that
  row instead and marks it `legacyTextCleared`. The details row used is always
  the one owned by the application's account (`loadDetailsRow`).
- Reads: `getById`, `getMyRecent` (the MCP list) and every reader of the text go
  through `readJobApplicationText`: the details row when it exists, else the
  legacy fields. `getMyJobsWithPrep`, the home and the text-free summaries do
  not carry the text: `getMyRecentSummaries` (newest 50, link-run prompt) and
  `getMyJobSummaries` (up to 2000, the cover letter and Mi CV duplicate
  selectors). The cover letter picker reads the picked application's text from
  `getById`.
- Old clients: `getMyJobs` is now iOS-only (no web code subscribes to it) and
  goes away in the contract. The iOS app reads the text from it and saves the notes
  it showed back (`ios/TopTech/Core/Backend/ConvexBackend.swift`,
  `ApplicationDraft.swift`, `CVRoastJob.swift`). While `getMyJobs` exists it
  keeps returning the text: rows marked `legacyTextCleared` get it from their
  details row, so a flag flipped early cannot hide notes from iOS or let an iOS
  save overwrite them. The iOS change needed is in
  the iOS guide (not published).
- Plan reads (`jobSearch.loadPlanActivity`): tool goals read each week's index
  range, as many rows as the target for past weeks and up to
  `CURRENT_WEEK_READ_CAP` (100) for the current week. A count that reaches the
  cap is a lower bound: the goal carries `doneCapped: true` (the MCP
  `get_my_job_search_home` says so) and the home card never shows more than the
  target (at most 20).
- Lifecycle: deleting an application deletes its details row
  (`jobApplicationLink: 'part'`, `convex/lib/jobApplicationLinks.ts`); account
  erasure and export cover the table by `userId` (`convex/lib/accountData.ts`,
  appended ordinal).
- Backfill: `dataMaintenance:backfillJobApplicationDetails`, 100 applications
  per page, dry-run by default, copy only, idempotent and resumable.

### Rollout

Expand and contract. New writes fill both copies; a dry-run by default backfill
copies old rows; a setting then stops writing the legacy fields once every client
reads the details row, and can be turned back on without losing text; a last
migration drops the legacy fields and the fallback in `readJobApplicationText`.

## Consequences

### Benefits

- After the contract, the home, badge and lists read documents of a few hundred
  bytes, and editing notes no longer re-runs them with the text.
- The text stays in one owner-checked place, erased and exported with the account.

### Costs and risks

- Until the contract phase the legacy copy stays, so the read savings arrive
  only for rows written after the flip and fully after the contract.
- One extra indexed read in `getById` and `getMyRecent` (50 rows), one setting
  read per text write.
- `getMyJobs` keeps reading the details row of every cleared row for old
  clients until the iOS app moves to `getById` and the contract removes the join.

## Evidence

- Code: `convex/lib/jobApplicationDetails.ts`, `convex/lib/jobApplicationWrite.ts`,
  `convex/dataMaintenance.ts` (`backfillJobApplicationDetails`), `convex/schema.ts`.
- Tests: `tests/unit/convex/job-application-details.test.ts` (dual write,
  setting on, fallback, backfill idempotency and resume, delete cascade,
  account erasure, export, iOS-style list round trip, foreign details row),
  `tests/unit/convex/job-search-bounded-reads.test.ts` (plan equivalence, clock
  changes, the count cap, badge and home on the same newest rows),
  `tests/unit/app/cover-letter/cover-letter-page-client.test.tsx`,
  `tests/unit/convex/maintenance-dry-run-default.test.ts`,
  `tests/unit/convex/table-registry.test.ts`, `tests/unit/convex/account-tables-ordinals.test.ts`.

## Follow-up

- Run the rollout above, then the contract PR.
- The prep checklist (`loadPrepIndex`, `convex/lib/preparation.ts`) still reads
  every row of the five prep tables for the user; it needs its own
  lightweight link table or per-application flags (a separate expand/contract).

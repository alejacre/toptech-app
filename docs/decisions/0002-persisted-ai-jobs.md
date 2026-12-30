# ADR 0002: Persist AI workflows

- Status: Accepted
- Documented: 2026-08-11
- Authors: TOPTECH maintainers
- Supersedes: N/A
- Superseded by: N/A

## Context

Model calls can be slow, fail, retry, or outlive a page refresh. Keeping an HTTP
request open combines transport, progress, and results, and can leave users with
an unrecoverable loading state.

## Options considered

1. Wait for the complete result inside each route handler.
2. Keep progress state only in the client.
3. Persist a generic job and observe it reactively.

## Decision

AI tools create an `aiJobs` record and return its `jobId`. Convex executes the
work through an internal action. The client observes job state; the final
result lives in the feature-specific table.

The backend deduplicates matching active submissions, protects terminal states,
and uses a watchdog for stuck jobs. The client can recover a job from
`sessionStorage` or `getLatestActive`.

User MCP operations expected to fit comfortably inside the transport budget may
reuse the synchronous execution core. CV Roast and Resume Builder use persisted
jobs: their `run_*` tools return a job ID, `get_ai_job_result` reports progress,
and the completed read idempotently stores the feature-specific result.

## Consequences

### Benefits

- Refreshes and reconnections do not lose active state.
- Failure, timeout, and completion are observable and truthful.
- The UI does not need simulated progress. `src/components/loading.tsx`
  renders the persisted `status`, the elapsed time since `createdAt`, and an
  indeterminate bar; `aiJobs.getStatus` exposes `createdAt` and `completedAt`
  for that purpose and nothing from the prompt payload.
- Features share one job state machine.

### Costs and risks

- The system has both a transient job and a durable feature result.
- Feature persistence must avoid duplicate results.
- Provider, watchdog, and client timeouts must remain coherent.

## Evidence

- `src/lib/api/create-ai-job-route.ts`
- `convex/aiJobs.ts`
- `convex/aiJob.ts`
- `src/hooks/use-ai-job.ts`
- `src/hooks/use-ai-job-lifecycle.ts`
- `tests/unit/convex/aiJobs.test.ts`
- `tests/unit/hooks/use-ai-job-lifecycle.test.ts`

## Amendment (2026-12-04): server-side save

The client no longer writes the result: `completeJob` inserts the feature row
from the job's own result in the same transaction (`convex/lib/aiJobPersistence.ts`),
and the client links to the returned `resultId`.

# ADR 0015: One registry module per concept, imported by every runtime

- Status: Proposed
- Date: 2026-11-25
- Authors: agent + human reviewer
- Supersedes: N/A
- Superseded by: N/A

## Context

The same concepts were listed in many places across the browser, the Next.js
routes, the MCP server and Convex: the locales (`es`, `en`, `fr`, `it`), the AI
job types and what each one bills, the plans and their terms, the upload types
and sizes, the voice interview limits, the tables that hold storage fields or
counters, the tools of the navigation. The copies drifted. Verified examples
found while refactoring:

- `selfMappingRefine` billed differently in the MCP and in Convex, and a
  `mockInterview` job type was accepted that nothing created.
- A second storage field on a table passed the per-table test, so the orphan
  purge could delete referenced blobs.
- `/self-mapping` was missing from the assistant's page allowlist, so its
  `open_page` proposals were refused.

Convex bundles the `src/**` files it imports with its own TypeScript
configuration (`convex/tsconfig.json`), which has no `@/` path alias, and it
cannot bundle Next-only packages (`next`, `next-intl`, `server-only`). A module
both runtimes import therefore has to be reachable through relative imports
only.

## Options considered

1. Keep one copy per runtime and add drift tests that compare them.
2. Keep the data in Convex and expose it to the frontend through queries.
3. Generate per-runtime copies from a single source file at build time.
4. One import-free module per concept that every consumer imports directly,
   with derived lists, types and validators, and a test that guards what
   Convex can bundle.

## Decision

Option 4. Each concept has one registry module; every other file derives its
lists, types, Zod schemas and Convex validators from it, and per-runtime
behaviour keyed by the concept is typed `satisfies Record<Key, …>` so a new
entry fails TypeScript until every map handles it.

- Registries Convex reaches (`src/i18n/locales.ts`,
  `src/lib/constants/ai-job-types.ts`, `src/lib/constants/ai-models.ts`,
  `src/lib/constants/plans.ts`, `src/lib/constants/plan-limits.ts`,
  `src/lib/utils/upload-rules.ts`, `convex/lib/voiceInterviewValidators.ts`,
  `convex/lib/jobApplicationStatus.ts`) hold plain data and pure functions,
  import only through relative paths, and pull in no Next-only package.
- Registries one runtime reads (`convex/lib/tables.ts`,
  `src/lib/tool-catalogue.ts`, `src/lib/mcp/scopes.ts`) follow the same rule of
  one list, without the import restriction.
- `tests/unit/convex/convex-bundle-imports.test.ts` walks every import
  reachable from `convex/**` and fails on an `@/` import (type-only included),
  an unresolved relative path, a Next-only package or a missing package. It
  replaces the hand-kept ESLint block that missed `src/i18n/locales.ts`.

Option 1 keeps the drift and only detects it. Option 2 adds a network round
trip and a loading state to data that never changes at run time, and the
pricing cards and the sitemap render without a Convex session. Option 3 adds a
build step and generated files to review for what a relative import already
gives.

## Consequences

### Benefits

- A locale, job type, plan, upload rule, table or tool is added in one place.
- The browser check and the server guard accept the same files, plans and
  limits by construction.
- A missing entry in a per-type map is a compile error, not a runtime gap.

### Costs and risks

- Registry modules Convex reaches cannot use `@/` aliases or Next-only
  packages, and must stay small: everything they import is bundled into
  Convex.
- A registry that holds UI concerns (icons in `src/lib/tool-catalogue.ts`)
  cannot be shared with Convex; its Convex-facing facts must live in an
  import-free module instead.
- Persisted values (job types in `aiJobs` rows, plan codes in
  `billingSubscriptions`, statuses in `jobApplications`) are contracts:
  removing an entry still needs a data check, which the registry does not do.

## Evidence

- Code: the modules listed under Decision; `convex/lib/aiJobs/budget.ts`,
  `convex/lib/aiJobPersistence.ts` and `convex/aiJob.ts` key behaviour by
  `AiJobType`.
- Tests: `tests/unit/convex/convex-bundle-imports.test.ts`,
  `tests/unit/convex/table-registry.test.ts`,
  `tests/unit/lib/constants/ai-job-types.test.ts`,
  `tests/unit/lib/constants/plans.test.ts`.

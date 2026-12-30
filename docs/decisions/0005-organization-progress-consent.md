# ADR 0005: Versioned consent for organization progress

- Status: Accepted (amended 2026-08-25)
- Documented: 2026-08-19
- Authors: TOPTECH maintainers
- Supersedes: N/A
- Superseded by: N/A

## Amendment (2026-08-25)

By explicit product decision from the owner, `org_admin` is exempt from
per-student consent for the cohort progress report
(`cohorts.getProgressReport`): an active `org_admin` reads the aggregated
progress of the students of the organization's cohorts directly, with the
report declaring `org_admin_role_exempt` and every read still written to
`organizationProgressReadAudit`. Coordinators remain consent-gated exactly as
decided below. The same exemption applies to the per-student
`organizationProgress.readForOrganization` contract, which retains its
narrower active-cohort and active-enrollment checks. See
docs/b2b-multitenancy.md "Cohort progress reporting" (removed 2026-12-04; the contract is `tests/unit/convex/cohort-progress-report.test.ts`).

## Context

Organizations and cohorts already provide a tenant boundary, but they do not
authorize access to a student's professional data. TOPTECH needs a narrow way
for active institutional staff to follow educational progress without turning
organization membership into blanket access to CVs, applications, salaries, or
AI output.

Consent must be explicit, organization-specific, granular, versioned, and
revocable. The server must enforce it without trusting client state, and
successful institutional reads need a minimal audit trail.

## Options considered

1. Treat active cohort enrollment as implied consent.
2. Store one client-managed sharing toggle without versioning or read audit.
3. Store server-enforced scopes per organization and version, preserve consent
   events, and audit successful aggregate reads.

## Decision

Use option 3.

The purpose is limited to educational support and cohort follow-up. It does not
authorize recruitment, employment decisions, advertising, or marketing.

The initial scopes are:

- `journey_progress`;
- `tool_activity`;
- `application_progress`; and
- `milestone_progress`.

Scopes expose aggregate states, counts, and timestamps only. They exclude raw
professional content, salary values, company and role names, free-form notes,
evidence notes, and scores.

The current consent version is a server constant. A different version does not
authorize reads until the student grants the current version.

Institutional reads end in a Convex mutation that re-verifies the active
organization, reader role, student membership, cohort enrollment, current
version, activation gate, and requested scopes, then inserts the audit row in
the same transaction as the response is released. The per-student web read
(`organizationProgress.readForOrganization`) is an action that aggregates and
then calls that finalizing `internalMutation`; the B2B MCP reads and the cohort
report are mutations directly. The cohort report requests three of the four
scopes (`journey_progress`, `tool_activity`, `application_progress`);
`milestone_progress` is not part of the report.

Students can update scopes, revoke one organization, revoke every organization,
and export their own consent state, event history, and institutional read
audit. Exported audit rows omit reader membership identity.

No retention cron, physical deletion, or anonymization policy is introduced by
this decision. Those actions require a separate approved decision.

Operational activation is an additional safety gate, not a consent-policy
change. `ORGANIZATION_PROGRESS_ENABLED` defaults false in Convex and must be
the exact string `true` for new grants and every institutional read. The gate
is rechecked in the final read-and-audit transaction before any progress row
is released. Listing consent state, revoking one or all grants, and exporting
the student's own history remain available while it is off. The separate
`NEXT_PUBLIC_ORGANIZATION_PROGRESS_ENABLED` build-time flag controls only the
Profile UI for creating or updating grants; it is not backend authorization
and does not hide revocation, history, or export.

## Consequences

### Benefits

- Organization progress is default-deny and server-derived.
- Revocation blocks subsequent reads immediately.
- Consent changes and successful reads are provable without storing payloads.
- The same boundary can support a future dashboard or coordinator MCP without
  changing the trust model.

### Costs and risks

- Institutional reads use mutations because queries cannot write audit rows.
- Aggregate counts are bounded and report when source data was truncated.

## Evidence

- Code: `convex/lib/organizationProgressFeature.ts`,
  `convex/organizationProgress.ts`, `convex/cohorts.ts`,
  `convex/lib/organizationProgressSummary.ts`, and `convex/schema.ts`
- UI: `src/app/[locale]/(app)/profile/_components/organization-privacy-controls.tsx`
- Tests: `tests/unit/convex/organizationProgress.test.ts` and
  `tests/unit/components/profile/organization-privacy-controls.test.tsx`

## Follow-up

- Reuse this boundary from any future institutional dashboard or coordinator
  MCP instead of adding parallel authorization.

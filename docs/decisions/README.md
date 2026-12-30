# Decision records

This directory contains Architecture Decision Records (ADRs). They preserve
reasoning that is not obvious from the code alone.

## When to create an ADR

Create an ADR when a decision:

- Changes a boundary between the frontend, API, Convex, or a provider.
- Defines a security, privacy, ownership, or billing rule.
- Introduces a pattern that other features must follow.
- Chooses between alternatives with meaningful costs.
- Is difficult or expensive to reverse.

Do not create an ADR for a local bug fix, rename, or implementation detail
already governed by an existing decision.

## Maintainer and agent workflow

1. Copy `0000-template.md` using the next available number and a stable slug.
2. Describe the problem and real alternatives before describing the solution.
3. Separate verified facts from assumptions.
4. Link files, tests, commits, or tickets that verify the decision.
5. Mark the ADR as `Proposed`. Only an implemented decision can be `Accepted`.
6. Do not rewrite an accepted decision to change its meaning. Create a new ADR
   that supersedes it and link both records.

Agents may draft or update ADRs during a task, but they must not invent human
consensus. Without explicit confirmation, the status remains `Proposed`.

## Statuses

- `Proposed`: awaiting approval or implementation.
- `Accepted`: active and reflected in the code.
- `Superseded`: replaced by another ADR.
- `Rejected`: considered and declined.

## Index

| ADR                                           | Status     | Decision                                                                   |
| --------------------------------------------- | ---------- | -------------------------------------------------------------------------- |
| [0001](0001-server-side-authorization.md)     | Accepted   | Authorize inside every public Convex boundary                              |
| [0002](0002-persisted-ai-jobs.md)             | Accepted   | Use persisted jobs for AI workflows                                        |
| [0003](0003-server-derived-entitlements.md)   | Accepted   | Derive plans, quotas, and models on the server                             |
| [0004](0004-separate-mcp-trust-models.md)     | Superseded | Separate admin and user MCP trust models (see 0007)                        |
| [0005](0005-organization-progress-consent.md) | Accepted   | Require scoped student consent for organization progress                   |
| [0006](0006-openai-model-tiers.md)            | Accepted   | Run the free tier on luna and the paid tier on terra (free tier: see 0008) |
| [0007](0007-single-mcp-server.md)             | Accepted   | One MCP server with server-derived scopes                                  |
| [0008](0008-gpt-6-luna-free-tier.md)          | Proposed   | Move the free tier to gpt-6-luna; paid stays on terra (paid: see 0014)     |
| [0009](0009-google-one-tap.md)                | Proposed   | Default-off Google One Tap through the `google` account                    |
| [0010](0010-voice-mock-interview.md)          | Proposed   | Mock Interview is a realtime voice call billed in server-measured minutes  |
| [0011](0011-linkedin-sign-in.md)              | Proposed   | LinkedIn sign-in behind a server-side launch gate                          |
| [0012](0012-native-ios-client-auth.md)        | Proposed   | Native iOS app: Convex Auth JWT as Bearer, OAuth back to `toptech://auth`  |
| [0013](0013-native-sign-in-with-apple.md)     | Proposed   | Native Sign in with Apple through a default-off `apple-native` provider    |
| [0014](0014-gpt-6-2-sol-paid-tier.md)         | Proposed   | Paid tier on gpt-6.2-sol at low effort; free tier stays on gpt-6-luna      |
| [0015](0015-one-registry-per-concept.md)      | Proposed   | One import-free registry module per concept, imported by every runtime     |
| [0016](0016-job-application-details.md)       | Proposed   | Job description and notes in jobApplicationDetails (expand/contract)       |
| [0017](0017-single-language-prompts.md)       | Proposed   | One English instruction set per AI prompt, shipped per locale on blind A/B |
| [0018](0018-bounded-prep-checklist-reads.md)  | Proposed   | Probe prep per application on screen; prep-link table designed for later   |

<p align="center">
  <img src="public/images/toptechlogo.png" alt="" width="72" height="72" />
</p>

<h1 align="center">TŌPTĒCH</h1>

<p align="center">A career platform with AI tools for finding a job in tech, on the web and on iOS.</p>

<p align="center">
  <a href="https://github.com/alejacre/toptech-app/actions/workflows/check.yml"><img src="https://github.com/alejacre/toptech-app/actions/workflows/check.yml/badge.svg" alt="Checks" /></a>
</p>

![CV Roast: a score, a six-second verdict and the changes that matter most](docs/images/cv-roast.png)

TŌPTĒCH ran during 2026 and [closed](https://www.toptech.es) on 30 December 2026. This is its code, published to be read. The screenshots use a made-up account.

## What it did

- **CV Roast** read a CV like a recruiter would and proposed rewrites that only used facts already in it.
- **Mock Interview** ran a spoken interview in real time and returned a report, question by question.
- **Salary Radar** estimated a salary range for a role, a level and a city.
- **Brand Boost** reviewed a LinkedIn profile and rewrote its headline and summary.
- **Applications** kept each job offer with its tailored CV, cover letter, fit analysis and interview practice.
- **An MCP server** offered the same tools inside Claude, ChatGPT or Cursor.
- **Organizations** gave schools their own cohorts, where coordinators saw a student's progress only with their consent. Organization admins had audited access to it.

It worked in Spanish, English, French and Italian.

| Mock Interview                                                                                       | Salary Radar                                                                   |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| ![Interview report with a score and what was missing in each answer](docs/images/mock-interview.png) | ![Salary range with minimum, median and maximum](docs/images/salary-radar.png) |

The iOS app is native SwiftUI, over the same backend:

| CV Roast                                               | Live interview                                                           | Report                                                       |
| ------------------------------------------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------ |
| ![CV score on the phone](docs/images/ios-cv-roast.png) | ![Spoken interview with a written answer](docs/images/ios-interview.png) | ![Interview report on the phone](docs/images/ios-report.png) |

## How an AI job works

An analysis takes up to a minute and costs money, so it cannot depend on an open tab. The browser only asks for it and watches the result arrive.

```mermaid
sequenceDiagram
    participant App as Web, iOS or MCP
    participant Convex
    participant OpenAI
    App->>Convex: Ask for a CV analysis
    Convex->>Convex: Check the plan and store the job
    Convex->>OpenAI: Send the prompt
    OpenAI-->>Convex: Structured answer
    Convex->>Convex: Reject invented facts, then save
    Convex-->>App: The result appears by itself
```

A failed call does not spend a use of the plan. A daily cap on failures stops anyone from running up the bill with inputs made to fail.

## Worth reading

- **AI output that cannot invent facts.** A CV rewrite is checked against the original before it is saved: [`resume-output-invariants.ts`](src/lib/ai/utils/resume-output-invariants.ts).
- **AI jobs that survive a closed tab:** [`convex/aiJob.ts`](convex/aiJob.ts), [ADR 0002](docs/decisions/0002-persisted-ai-jobs.md).
- **One MCP server for every role.** Each credential unlocks only its own tools: [`src/lib/mcp`](src/lib/mcp), [ADR 0007](docs/decisions/0007-single-mcp-server.md).
- **Plans decided on the server.** The browser never says what a user paid for: [ADR 0003](docs/decisions/0003-server-derived-entitlements.md).
- **Prompts chosen by measurement.** Blind comparisons between models and prompts: [`scripts/model-ab`](scripts/model-ab), [ADR 0017](docs/decisions/0017-single-language-prompts.md).
- **A voice interviewer tested by a simulated candidate:** [`scripts/voice-eval`](scripts/voice-eval).
- **A switch that closed the site** and kept sign-in open so people could take or delete their data: [`src/lib/app-closed`](src/lib/app-closed).

The 18 [decision records](docs/decisions/README.md) explain why each piece is the way it is.

## Built with

| Part               | With                                                                                     |
| ------------------ | ---------------------------------------------------------------------------------------- |
| Web                | Next.js 16, React 19, TypeScript, Tailwind CSS 4                                         |
| Backend            | Convex: database, files, scheduled jobs and sign-in                                      |
| iOS                | SwiftUI, in [`ios`](ios)                                                                 |
| AI                 | OpenAI, including real-time voice                                                        |
| Payments and email | Stripe, Resend                                                                           |
| Toolchain          | Bun installs, runs, tests, type-checks, lints and formats. Playwright drives the browser |

## Run it

You only need [Bun](https://bun.sh) 1.5 or later.

```bash
git clone https://github.com/alejacre/toptech-app.git
cd toptech-app
bun install
bun run check
```

`check` runs the types, the lint and more than 7,600 tests. It needs no account.

To see the public pages, with no backend behind them:

```bash
NEXT_PUBLIC_CONVEX_URL=https://happy-animal-123.convex.cloud bun run dev
```

Sign-in and the tools need your own Convex project, and an OpenAI key for the AI:

```bash
cp .env.example .env.local
bunx convex dev
bun run dev
```

## What is not here

The git history, the operating guides, the real testimonials and the photos stay private. Names, addresses and server names in the code are examples.

## Rights

Copyright 2026 Alejandro Diez and Laura Pérez. You can read and run the code; it has no open source licence, so reusing it needs permission. The fonts keep their own licences, next to each one. Company names and logos belong to their owners, with no affiliation or endorsement.

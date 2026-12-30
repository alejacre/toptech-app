# ADR 0010: Mock Interview is a realtime voice call billed in minutes

- Status: Proposed
- Date: 2026-10-08
- Authors: agent + the owner (reviewer)
- Supersedes: N/A
- Superseded by: N/A

## Context

The Mock Interview asked one question at a time: TTS read the question, the
candidate recorded an answer, Whisper transcribed it, a follow-up job asked up
to two follow-ups and an analysis job scored the single answer. Each answer
was one billed use. The hidden `/voice-lab` prototype ran a live interviewer
on `gpt-realtime-2.1` over WebRTC; the owner tried it and asked to replace the
old flow with it, after testing that the interviewer behaves as intended.

Facts that shaped the design (verified against the API on 2026-10-08):

- `POST /v1/realtime/calls` (multipart `sdp` + `session`) returns the SDP
  answer and a `Location: /v1/realtime/calls/rtc_…` header; the call id is
  the last segment.
- `POST /v1/realtime/calls/{call_id}/hangup` with the server key returns 200
  and closes the browser's data channel within ~200 ms; a second hang-up
  returns 404 `call_id_not_found`.
- `response.create` with `response.instructions` replaces the session
  instructions for that response, so the opening cue is sent as a system item.
- Realtime bills tokens (audio in 1 token / 100 ms, out 1 token / 50 ms), not
  seconds, and the browser holds the media: the server cannot read the call's
  duration from OpenAI.

## Options considered

1. Keep per-use billing (one use per call). Simple, but a 20-minute call and
   a 1-minute call cost the same use while their cost differs 20×.
2. Bill minutes measured by the browser. The browser can lie or never report.
3. Bill minutes measured by the server, with a server-side hang-up at the
   reservation (chosen).

## Decision

- `/mock-interview` is a live voice interview: setup (company, role, type,
  10/15/20 min, language) → call → whole-interview analysis → report. The
  prompt is `src/lib/ai/prompts/mock-interview/voice-interviewer.ts`; the
  session config, opening, time cues and typed-answer events are shared with
  the evaluation in `src/lib/voice-interview/realtime.ts`.
- Minutes are the `mockInterview` column of the plan tables: Free 3 (lifetime, over as many calls as fit),
  Pro 120 per 3-month plan, Elite 300 per plan, legacy monthly plans 20 per
  month. Admins, testers and whitelisted accounts are metered and shown as
  unlimited; they now stop at 3x the Elite minutes in a rolling 30 days.
- `voiceInterviewSessions` is the ledger. The route reserves
  min(remaining, length + 2 min) before minting; `attachCall` arms
  `enforceLimit` at the reservation, which hangs up through OpenAI. The browser
  heartbeats every 20 s; a call without a heartbeat for 60 s is hung up, and
  one that never sent its first heartbeat is hung up after 15 s.
  `end` settles the server-clock seconds from mint to hang-up and hangs up at
  once, so ending is the only way to stop the meter and also stops the call.
- The transcript is stored on the session; the analysis is a no-quota
  `mockInterviewVoice` aiJob that reads the transcript from the session (never
  from the request), allowed once per finished call, and `completeJob` inserts
  the `mockInterviews` row (`format: 'voice'`), so badges, the weekly plan and
  the candidatura workspace count it like before.
- The user MCP `run_mock_interview` keeps its name but returns an explanation
  and the link: an MCP client cannot hold a WebRTC call.

## Consequences

### Benefits

- A client cannot talk past its reservation or stop the meter while talking.
- The owner's behaviour expectations are checked by `scripts/voice-eval`
  against the exact production session config.

### Costs and risks

- The browser can send `session.update` on its own data channel and change
  the interviewer for its own call. Cost stays bounded by the reservation.
- Billing is wall-clock seconds, including silence; OpenAI bills tokens. The
  minute prices in the plans assume the measured cost per minute in
  the evaluation summary (not published).
- Whisper ASR and TTS stay only for the onboarding interview.
  Update 2026-11-24: `whisper-1` shuts down on 2027-02-26 and every
  `/v1/audio/speech` model on 2027-01-06. Onboarding now transcribes with
  `gpt-transcribe` (text only; fluency timing comes from the microphone level
  sampled in the browser) and reads questions with `gpt-audio-1.5` on Chat
  Completions, whose own transcript must match the question before the audio
  is cached.

## Evidence

- Code: `convex/voiceInterviews.ts`, `convex/lib/voiceQuota.ts`,
  `src/app/api/mock-interview/voice/*`, `src/lib/voice-interview/realtime.ts`.
- Tests: `tests/unit/convex/voice-interviews.test.ts`,
  `tests/integration/api/voice-interview.test.ts`,
  `tests/unit/lib/ai/prompts/voice-interview.test.ts`.
- Evaluation: `scripts/voice-eval/`.

## Follow-up

- Revisit the minute allowances once real cost per minute is observed in
  production usage.

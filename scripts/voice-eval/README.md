# Voice mock-interview eval

Runs full simulated voice interviews against the production Realtime setup
(`buildRealtimeSession`, `buildVoiceInterviewerPrompt`, `openingEvents`,
`timeCueItem`) over the WebSocket API, then grades each transcript with an LLM
judge against the behaviour spec in `voice-interviewer.ts`.

How a run works:

1. `session.update` with the production session object, then the opening events.
2. A simulated candidate (`gpt-5.6-terra`, persona from `scenarios.ts`) writes each answer.
3. `gpt-4o-mini-tts` turns it into 24 kHz PCM. The "microphone" streams 100 ms
   chunks in real time for the whole call (faint noise when silent), so semantic
   VAD, turn commits and the transcription model behave as in the browser. There is
   no manual commit unless VAD stays silent for 15 s (recorded as a finding).
4. A simulated clock (interviewer audio + candidate speech + measured latency +
   1 s reaction gap) injects the time cues at planned − 2 min and at planned.
5. Stops on `end_interview`, at planned + 3 min, or after 30 turns.
6. `judge.ts` scores 10 rules (pass / fail / n/a) with structured output.

Usage (key read from `OPENAI_API_KEY` or `.env.local`, never printed):

```bash
bun scripts/voice-eval/run.ts --round r1 [--only strong-es,vague-en] [--concurrency 6] [--full15]
bun scripts/voice-eval/run.ts --round r1 --model gpt-realtime-2.1-mini   # other realtime model (priced in openai.ts)
bun scripts/voice-eval/run.ts --round r1 --rejudge          # re-grade saved transcripts only
bun scripts/voice-eval/summarize.ts r1 [r2 ...]             # pass rates, latency, cost
bun scripts/voice-eval/probe-session.ts '{"x":{"reasoning":{"effort":"low"}}}'  # check session params, no cost
bun scripts/voice-eval/run.ts --round r1 --patch '{"audio":{"input":{"transcription":{"model":"gpt-transcribe"}}}}'
```

`--patch` deep-merges into the production session, so the example above changes
only the transcription model and keeps language, VAD and noise reduction.
`gpt-transcribe` bills per minute and reports no tokens, so the run's
transcription cost reads $0; price it at the list rate per minute.

Output goes to `../voice-eval-output/rounds/<round>/`
(`<run>.json`, `<run>.md`, `<run>.judge.json`). Every measured cost is
appended to `ledger.jsonl`. New runs are not started once the ledger reaches $13.

Cost: about $0.25 per 5-minute run all-in, and $0.95 for a 15-minute run.
Runs default to 5 minutes. `--full15` runs the two 15-minute specs at full length.

/**
 * Runs one simulated voice interview over the Realtime WebSocket with the
 * production session config, prompt, opening events and time cues.
 *
 * The "microphone" streams 100 ms PCM chunks in real time for the whole call
 * (low-level noise when the candidate is silent, TTS speech when answering),
 * so semantic VAD, turn commits and gpt-4o-transcribe run exactly as in the
 * browser. The interview clock is simulated: interviewer audio + candidate
 * speech + measured response latency + a 1 s reaction gap per turn.
 */
import WebSocket from 'ws';
import {
  dueTimeCues,
  endOfInterviewRequest,
  scheduleTimeCues,
} from '../../src/components/voice-interview/lib/call-protocol';
import {
  buildRealtimeSession,
  END_INTERVIEW_TOOL,
  goodbyeEvents,
  openingEvents,
  REALTIME_MODEL,
  timeCueItem,
  type TimeCue,
} from '../../src/lib/voice-interview/realtime';
import { buildVoiceInterviewerPrompt } from '../../src/lib/ai/prompts/mock-interview/voice-interviewer';
import { candidateAnswer, type Exchange } from './candidate';
import { streamCoachTip, type CoachTip } from './coach';
import {
  addRealtimeTokens,
  apiKey,
  emptyRealtimeCost,
  PRICES,
  realtimeUsd,
  sum,
  type RealtimeCost,
  type RealtimeUsage,
} from './openai';
import type { RunSpec } from './scenarios';
import { BYTES_PER_SECOND, synthesize } from './tts';

const CHUNK_MS = 100;
const CHUNK_BYTES = (BYTES_PER_SECOND * CHUNK_MS) / 1000;
const REACTION_GAP_S = 1.0;
const VAD_TIMEOUT_MS = 15000;
const MAX_TURNS = 30;
const GOODBYE_TIMEOUT_MS = 15000;

export interface TurnRecord {
  index: number;
  candidateIntended?: string;
  candidateTranscript?: string;
  candidateItemIds?: string[];
  candidateSpeechSec?: number;
  interviewer: string;
  interviewerAudioSec: number;
  responseId: string;
  responseStatus: string;
  simStartSec: number;
  latency: {
    openingToAudioMs?: number;
    speechStoppedToAudioMs?: number;
    speechEndToAudioMs?: number;
    vadDelayMs?: number;
  };
  manualCommit?: boolean;
  functionCall?: { name: string; arguments: string };
  /** Goodbye the client requested after a silent end_interview (production fallback). */
  clientGoodbye?: boolean;
}

export interface RunResult {
  spec: RunSpec;
  promptChars: number;
  sessionEcho: Record<string, unknown>;
  turns: TurnRecord[];
  overlaps: { responseId: string; duringTurn: number; status?: string; transcript?: string }[];
  cues: { cue: TimeCue; simSec: number; duringCandidateSpeech: boolean; beforeTurn: number }[];
  endInterview: {
    called: boolean;
    reason?: string;
    turn?: number;
    goodbyeInSameResponse?: boolean;
    goodbyeText?: string;
  };
  /** Realtime model the run used. */
  model: string;
  stopReason: 'end_interview' | 'sim_cap' | 'turn_cap' | 'cost_cap' | 'error';
  /** Set when end_interview came without spoken audio and the client asked for the goodbye. */
  silentEnd?: { recovered: boolean; goodbyeText?: string; goodbyeAudioSec?: number; latencyMs?: number };
  error?: string;
  simDurationSec: number;
  wallDurationSec: number;
  candidateAudioSec: number;
  interviewerAudioSec: number;
  findings: string[];
  apiErrors: unknown[];
  responses: { id: string; atSec: number; status?: string; audioSec: number; usage?: RealtimeUsage }[];
  /** Live-feedback tips (only when spec.liveFeedback). */
  coachTips: CoachTip[];
  usage: {
    realtimeTokens: RealtimeCost;
    realtimeUsd: RealtimeCost;
    transcriptionTokens: { audio: number; text: number; out: number };
    transcriptionUsd: number;
    ttsUsd: number;
    candidateUsd: number;
  };
}

/** The subset of Realtime server events this harness reads. */
interface RtResponse {
  id: string;
  status: string;
  output?: { type: string; name?: string; arguments?: string }[];
  usage?: RealtimeUsage;
}
interface RtSession {
  model?: string;
  reasoning?: unknown;
  instructions?: string;
  audio?: {
    input?: { turn_detection?: unknown; noise_reduction?: unknown; transcription?: unknown };
    output?: { voice?: string };
  };
  tools?: { name: string }[];
}
interface RtEvent {
  type: string;
  response?: RtResponse;
  response_id?: string;
  item_id?: string;
  delta?: string;
  transcript?: string;
  audio_end_ms?: number;
  error?: unknown;
  session?: RtSession;
  usage?: {
    type?: string;
    input_token_details?: { audio_tokens?: number; text_tokens?: number };
    output_tokens?: number;
  };
}

interface Ev {
  t: number;
  e: RtEvent;
}

interface RespInfo {
  id: string;
  createdAt: number;
  firstAudioAt?: number;
  audioBytes: number;
  transcript: string;
  done?: RtResponse;
}

function noiseChunk(): Buffer {
  const b = Buffer.alloc(CHUNK_BYTES);
  for (let i = 0; i < CHUNK_BYTES; i += 2) b.writeInt16LE(Math.round((Math.random() - 0.5) * 40), i);
  return b;
}

/** Drops leading/trailing near-silence so "speech end" is the real end of speech. */
function trimSilence(pcm: Buffer): Buffer {
  const n = Math.floor(pcm.length / 2);
  const loud = (i: number) => Math.abs(pcm.readInt16LE(i * 2)) > 600;
  let a = 0;
  while (a < n && !loud(a)) a++;
  let b = n - 1;
  while (b > a && !loud(b)) b--;
  const pad = 2400; // keep 100 ms around the speech
  return pcm.subarray(Math.max(0, a - pad) * 2, Math.min(n, b + pad) * 2);
}

export async function runInterview(
  spec: RunSpec,
  opts: {
    sessionPatch?: Record<string, unknown>;
    log?: (s: string) => void;
    maxRealtimeUsd?: number;
    /** Realtime model to test; defaults to the production model. */
    model?: string;
  } = {},
): Promise<RunResult> {
  const log = opts.log ?? (() => {});
  const lang = spec.config.language;
  const plannedSec = spec.config.durationMinutes * 60;
  const prompt = buildVoiceInterviewerPrompt(spec.config);
  const model = opts.model ?? REALTIME_MODEL;
  // Deep merge, so a patch such as {"audio":{"input":{"transcription":{"model":"…"}}}}
  // changes one field and keeps the rest of the production session (language, VAD).
  const session = deepMerge(buildRealtimeSession(prompt, lang, model), opts.sessionPatch ?? {});

  const result: RunResult = {
    spec,
    promptChars: prompt.length,
    sessionEcho: {},
    turns: [],
    overlaps: [],
    cues: [],
    endInterview: { called: false },
    model,
    stopReason: 'error',
    simDurationSec: 0,
    wallDurationSec: 0,
    candidateAudioSec: 0,
    interviewerAudioSec: 0,
    findings: [],
    apiErrors: [],
    responses: [],
    coachTips: [],
    usage: {
      realtimeTokens: emptyRealtimeCost(),
      realtimeUsd: emptyRealtimeCost(),
      transcriptionTokens: { audio: 0, text: 0, out: 0 },
      transcriptionUsd: 0,
      ttsUsd: 0,
      candidateUsd: 0,
    },
  };

  const wallStart = Date.now();
  const ws = new WebSocket(`wss://api.openai.com/v1/realtime?model=${encodeURIComponent(model)}`, {
    headers: { Authorization: `Bearer ${apiKey()}` },
  });

  const events: Ev[] = [];
  const responses = new Map<string, RespInfo>();
  const itemTranscripts = new Map<string, string>();
  let notify: (() => void) | null = null;
  let closed = false;

  ws.on('message', (raw) => {
    const e = JSON.parse(raw.toString()) as RtEvent;
    const t = Date.now();
    if (e.type === 'response.created' && e.response) {
      responses.set(e.response.id, { id: e.response.id, createdAt: t, audioBytes: 0, transcript: '' });
    } else if (e.type === 'response.output_audio.delta') {
      const r = responses.get(e.response_id ?? '');
      if (r) {
        r.firstAudioAt ??= t;
        r.audioBytes += Buffer.from(e.delta ?? '', 'base64').length;
      }
      return; // do not keep audio payloads in the event log
    } else if (e.type === 'response.output_audio_transcript.done') {
      const r = responses.get(e.response_id ?? '');
      if (r) r.transcript = (r.transcript ? r.transcript + ' ' : '') + (e.transcript ?? '');
    } else if (e.type === 'response.done' && e.response) {
      const r = responses.get(e.response.id);
      if (r) r.done = e.response;
      if (e.response.usage) addRealtimeTokens(result.usage.realtimeTokens, e.response.usage);
    } else if (e.type === 'conversation.item.input_audio_transcription.completed') {
      itemTranscripts.set(e.item_id ?? '', e.transcript ?? '');
      const u = e.usage;
      if (u?.type === 'tokens') {
        result.usage.transcriptionTokens.audio += u.input_token_details?.audio_tokens ?? 0;
        result.usage.transcriptionTokens.text += u.input_token_details?.text_tokens ?? 0;
        result.usage.transcriptionTokens.out += u.output_tokens ?? 0;
      }
    } else if (e.type === 'error') {
      result.apiErrors.push(e.error);
      log(`API error: ${JSON.stringify(e.error).slice(0, 300)}`);
    } else if (e.type.endsWith('.delta')) {
      return;
    }
    events.push({ t, e });
    notify?.();
  });
  ws.on('close', () => {
    closed = true;
    notify?.();
  });
  ws.on('error', (err) => {
    result.apiErrors.push(String(err));
    closed = true;
    notify?.();
  });

  /** Next event at or after `cursor`, or null on timeout/close. */
  async function next(cursor: number, timeoutMs: number): Promise<Ev | null> {
    const deadline = Date.now() + timeoutMs;
    while (events.length <= cursor) {
      if (closed) return null;
      const left = deadline - Date.now();
      if (left <= 0) return null;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, left);
        notify = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      notify = null;
    }
    return events[cursor];
  }

  async function waitType(cursor: number, types: string[], timeoutMs: number): Promise<{ ev: Ev; cursor: number }> {
    let c = cursor;
    for (;;) {
      const ev = await next(c, timeoutMs);
      if (!ev) throw new Error(`timeout/closed waiting for ${types.join('|')}`);
      c++;
      if (types.includes(ev.e.type)) return { ev, cursor: c };
    }
  }

  const send = (o: unknown) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(o));

  // ---- microphone ----------------------------------------------------------
  type Chunk = { buf: Buffer; onSent?: () => void };
  const micQueue: Chunk[] = [];
  let micSent = 0;
  let micStart = 0;
  let micTimer: NodeJS.Timeout | null = null;
  function startMic() {
    micStart = Date.now();
    micTimer = setInterval(() => {
      const due = Math.floor((Date.now() - micStart) / CHUNK_MS);
      while (micSent < due) {
        const c = micQueue.shift();
        send({ type: 'input_audio_buffer.append', audio: (c?.buf ?? noiseChunk()).toString('base64') });
        micSent++;
        c?.onSent?.();
      }
    }, 20);
  }
  const micOffsetMs = () => micSent * CHUNK_MS;

  // ---- time cues -----------------------------------------------------------
  let sim = 0;
  const sentCues = new Set<TimeCue>();
  const cueSchedule = scheduleTimeCues(plannedSec); // same schedule as the production client
  function maybeCue(simNow: number, duringSpeech: boolean) {
    for (const cue of dueTimeCues(cueSchedule, simNow, sentCues)) {
      {
        sentCues.add(cue);
        send(timeCueItem(cue));
        result.cues.push({
          cue,
          simSec: Math.round(simNow),
          duringCandidateSpeech: duringSpeech,
          beforeTurn: result.turns.length,
        });
        log(`cue ${cue} at sim ${Math.round(simNow)}s`);
      }
    }
  }

  // ---- live-feedback coach (runs beside the interview, never blocks it) ----
  const coachTasks: Promise<void>[] = [];
  async function coachTurn(turn: number, question: string, itemIds: string[], speechEnd: number): Promise<void> {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline && (itemIds.length === 0 || itemIds.some((id) => !itemTranscripts.has(id)))) {
      await new Promise((r) => setTimeout(r, 50));
    }
    const answer = itemIds
      .map((id) => itemTranscripts.get(id) ?? '')
      .join(' ')
      .trim();
    const transcriptReadyMs = Date.now() - speechEnd;
    if (!answer) return;
    const tip = await streamCoachTip(
      {
        language: lang,
        companyName: spec.config.companyName,
        role: spec.config.role,
        question,
        answer,
        cvText: spec.config.cvText,
        jobDescription: spec.config.jobDescription,
        insights: spec.insights,
      },
      speechEnd,
    );
    result.coachTips.push({ turn, question, answer, transcriptReadyMs, ...tip });
  }

  function functionCallOf(resp: RtResponse | undefined): { name: string; arguments: string } | undefined {
    const fc = (resp?.output ?? []).find((o) => o.type === 'function_call');
    return fc ? { name: fc.name ?? '', arguments: fc.arguments ?? '' } : undefined;
  }

  try {
    let cursor = 0;
    ({ cursor } = await waitType(cursor, ['session.created'], 15000));
    send({ type: 'session.update', session });
    const upd = await waitType(cursor, ['session.updated', 'error'], 15000);
    cursor = upd.cursor;
    if (upd.ev.e.type === 'error') throw new Error(`session.update rejected: ${JSON.stringify(upd.ev.e.error)}`);
    const s: RtSession = upd.ev.e.session ?? {};
    result.sessionEcho = {
      model: s.model,
      reasoning: s.reasoning,
      turn_detection: s.audio?.input?.turn_detection,
      noise_reduction: s.audio?.input?.noise_reduction,
      transcription: s.audio?.input?.transcription,
      voice: s.audio?.output?.voice,
      tools: (s.tools ?? []).map((t) => t.name),
      instructionsChars: s.instructions?.length,
    };

    startMic();
    const openAt = Date.now();
    for (const ev of openingEvents(lang)) send(ev);

    const history: Exchange[] = [];
    let turnIdx = 0;

    // Opening response.
    for (;;) {
      const r = await waitType(cursor, ['response.done'], 60000);
      cursor = r.cursor;
      const info = responses.get(r.ev.e.response.id)!;
      if (info.audioBytes === 0 && r.ev.e.response.status !== 'completed') continue;
      const audioSec = info.audioBytes / BYTES_PER_SECOND;
      const fc = functionCallOf(r.ev.e.response);
      result.turns.push({
        index: 0,
        interviewer: info.transcript,
        interviewerAudioSec: audioSec,
        responseId: info.id,
        responseStatus: r.ev.e.response.status,
        simStartSec: 0,
        latency: { openingToAudioMs: info.firstAudioAt ? info.firstAudioAt - openAt : undefined },
        functionCall: fc,
      });
      sim += audioSec;
      history.push({ interviewer: info.transcript });
      break;
    }

    for (;;) {
      maybeCue(sim, false);
      const last = result.turns[result.turns.length - 1];
      if (last.functionCall?.name === END_INTERVIEW_TOOL) {
        result.stopReason = 'end_interview';
        // Mirror the production client: a silent end_interview gets a requested goodbye.
        const req = endOfInterviewRequest({ response: responses.get(last.responseId)?.done } as Record<
          string,
          unknown
        >);
        if (req && !req.spoke) {
          const gStart = events.length;
          const sentAt = Date.now();
          for (const ev of goodbyeEvents(req.callId, lang)) send(ev);
          result.silentEnd = { recovered: false };
          let gc = gStart;
          let gid: string | null = null;
          for (;;) {
            const ev = await next(gc, Math.max(1, sentAt + GOODBYE_TIMEOUT_MS - Date.now()));
            if (!ev) break;
            gc++;
            if (ev.e.type === 'response.created' && !gid) gid = ev.e.response?.id ?? null;
            if (ev.e.type === 'response.done' && ev.e.response?.id === gid) break;
          }
          const g = gid ? responses.get(gid) : undefined;
          if (g?.done) {
            const audioSec = g.audioBytes / BYTES_PER_SECOND;
            result.silentEnd = {
              recovered: audioSec > 0.5,
              goodbyeText: g.transcript,
              goodbyeAudioSec: audioSec,
              latencyMs: g.firstAudioAt ? g.firstAudioAt - sentAt : undefined,
            };
            result.turns.push({
              index: result.turns.length,
              interviewer: g.transcript,
              interviewerAudioSec: audioSec,
              responseId: g.id,
              responseStatus: g.done.status,
              simStartSec: Math.round(sim + (g.firstAudioAt ? (g.firstAudioAt - sentAt) / 1000 : 0)),
              latency: {},
              clientGoodbye: true,
            });
            sim += (g.firstAudioAt ? (g.firstAudioAt - sentAt) / 1000 : 0) + audioSec;
          }
          log(`silent end_interview -> requested goodbye: ${result.silentEnd.recovered ? 'spoken' : 'NOT spoken'}`);
        }
        break;
      }
      if (opts.maxRealtimeUsd && sum(realtimeUsd(result.usage.realtimeTokens, model)) > opts.maxRealtimeUsd) {
        result.stopReason = 'cost_cap';
        break;
      }
      if (sim > plannedSec + 180) {
        result.stopReason = 'sim_cap';
        break;
      }
      if (result.turns.length >= MAX_TURNS) {
        result.stopReason = 'turn_cap';
        break;
      }

      // Candidate answers.
      const ans = await candidateAnswer(spec, history, turnIdx);
      result.usage.candidateUsd += ans.usd;
      const tts = await synthesize(ans.text || '...', spec.voice, spec.answerLanguage);
      tts.pcm = trimSilence(tts.pcm);
      result.usage.ttsUsd += tts.usd;
      history[history.length - 1].candidate = ans.text;
      turnIdx++;

      sim += REACTION_GAP_S;
      const simSpeechStart = sim;
      const speechStartCursor = events.length;
      const speechStartWall = Date.now();
      const chunks: Chunk[] = [];
      for (let o = 0; o < tts.pcm.length; o += CHUNK_BYTES) {
        const buf = Buffer.alloc(CHUNK_BYTES);
        tts.pcm.copy(buf, 0, o, Math.min(o + CHUNK_BYTES, tts.pcm.length));
        const idx = chunks.length;
        chunks.push({ buf, onSent: () => maybeCue(simSpeechStart + ((idx + 1) * CHUNK_MS) / 1000, true) });
      }
      let speechEndWall = 0;
      let speechEndOffset = 0;
      await new Promise<void>((resolve) => {
        const lastChunk = chunks[chunks.length - 1];
        const prev = lastChunk.onSent;
        lastChunk.onSent = () => {
          prev?.();
          speechEndWall = Date.now();
          speechEndOffset = micOffsetMs();
          resolve();
        };
        micQueue.push(...chunks);
      });
      const speechSec = chunks.length * (CHUNK_MS / 1000);
      sim = simSpeechStart + speechSec;
      result.candidateAudioSec += speechSec;

      // Find the interviewer response that answers this turn.
      let c = speechStartCursor;
      let finalStop: Ev | null = null;
      let speechOpen = false;
      let target: string | null = null;
      let manualCommit = false;
      const itemIds: string[] = [];
      let doneEv: RtResponse | null = null;
      let coachSpawned = false;
      for (;;) {
        const waitMs = speechEndWall ? Math.max(1, speechEndWall + VAD_TIMEOUT_MS - Date.now()) : 60000;
        const ev = await next(c, target || manualCommit ? 60000 : waitMs);
        if (!ev) {
          if (closed) throw new Error('socket closed');
          if (!target && !manualCommit) {
            manualCommit = true;
            result.findings.push(
              `turn ${result.turns.length}: semantic VAD did not commit within ${VAD_TIMEOUT_MS / 1000}s of speech end; committed manually`,
            );
            send({ type: 'input_audio_buffer.commit' });
            send({ type: 'response.create' });
            finalStop = { t: Date.now(), e: { type: 'manual' } };
            continue;
          }
          throw new Error('timeout waiting for interviewer response');
        }
        c++;
        const e = ev.e;
        if (e.type === 'input_audio_buffer.speech_started') {
          speechOpen = true;
          if (e.item_id) itemIds.push(e.item_id);
        } else if (e.type === 'input_audio_buffer.speech_stopped') {
          speechOpen = false;
          if ((e.audio_end_ms ?? 0) >= speechEndOffset - 1500 || ev.t >= speechEndWall) {
            finalStop = ev;
            if (spec.liveFeedback && !coachSpawned) {
              coachSpawned = true;
              coachTasks.push(
                coachTurn(result.turns.length, history[history.length - 1].interviewer, itemIds, speechEndWall),
              );
            }
          }
        } else if (e.type === 'input_audio_buffer.committed') {
          if (manualCommit && e.item_id && !itemIds.includes(e.item_id)) itemIds.push(e.item_id);
        } else if (e.type === 'response.created') {
          if (!target && finalStop && !speechOpen) {
            target = e.response.id;
          } else if (!target) {
            result.overlaps.push({ responseId: e.response.id, duringTurn: result.turns.length });
          }
        } else if (e.type === 'response.done') {
          if (target && e.response.id === target) {
            if (e.response.status === 'cancelled' && (responses.get(target)?.audioBytes ?? 0) === 0) {
              target = null; // cut by the candidate; wait for the next one
              continue;
            }
            doneEv = e.response;
            break;
          }
        }
      }

      const info = responses.get(target!)!;
      const audioSec = info.audioBytes / BYTES_PER_SECOND;
      const latencyEnd = info.firstAudioAt ? info.firstAudioAt - speechEndWall : 0;
      const fc = functionCallOf(doneEv);
      result.turns.push({
        index: result.turns.length,
        candidateIntended: ans.text,
        candidateItemIds: itemIds,
        candidateSpeechSec: speechSec,
        interviewer: info.transcript,
        interviewerAudioSec: audioSec,
        responseId: info.id,
        responseStatus: doneEv.status,
        simStartSec: Math.round(sim + latencyEnd / 1000),
        latency: {
          speechStoppedToAudioMs: info.firstAudioAt && finalStop ? info.firstAudioAt - finalStop.t : undefined,
          speechEndToAudioMs: info.firstAudioAt ? latencyEnd : undefined,
          vadDelayMs: finalStop ? finalStop.t - speechEndWall : undefined,
        },
        manualCommit: manualCommit || undefined,
        functionCall: fc,
      });
      sim += latencyEnd / 1000 + audioSec;
      history.push({ interviewer: info.transcript || '(silence)' });
      void speechStartWall;
    }

    // Let pending transcriptions and coach tips arrive.
    await new Promise((r) => setTimeout(r, 2500));
    await Promise.race([Promise.all(coachTasks), new Promise((r) => setTimeout(r, 20000))]);
  } catch (err) {
    result.stopReason = 'error';
    result.error = String(err);
    log(`run error: ${String(err)}`);
  } finally {
    if (micTimer) clearInterval(micTimer);
    try {
      ws.close();
    } catch {}
  }

  // Fill candidate transcripts and overlap details.
  for (const t of result.turns) {
    if (t.candidateItemIds)
      t.candidateTranscript = t.candidateItemIds
        .map((id) => itemTranscripts.get(id) ?? '')
        .join(' ')
        .trim();
  }
  for (const o of result.overlaps) {
    const r = responses.get(o.responseId);
    o.status = r?.done?.status;
    o.transcript = r?.transcript;
    if (r && r.audioBytes > 0) {
      result.findings.push(
        `turn ${o.duringTurn}: interviewer audio started while the candidate was still speaking (${o.status}): "${(r.transcript ?? '').slice(0, 120)}"`,
      );
    }
  }
  for (const r of responses.values()) {
    result.responses.push({
      id: r.id,
      atSec: Math.round((r.createdAt - wallStart) / 100) / 10,
      status: r.done?.status,
      audioSec: Math.round((r.audioBytes / BYTES_PER_SECOND) * 10) / 10,
      usage: r.done?.usage,
    });
  }
  // end_interview anywhere?
  for (const [i, t] of result.turns.entries()) {
    if (t.functionCall?.name === END_INTERVIEW_TOOL) {
      let reason: string | undefined;
      try {
        reason = JSON.parse(t.functionCall.arguments).reason;
      } catch {}
      result.endInterview = {
        called: true,
        reason,
        turn: i,
        goodbyeInSameResponse: t.interviewerAudioSec > 0.5,
        goodbyeText: t.interviewer,
      };
      break;
    }
  }

  result.simDurationSec = Math.round(sim);
  result.wallDurationSec = Math.round((Date.now() - wallStart) / 1000);
  result.interviewerAudioSec = result.turns.reduce((a, t) => a + t.interviewerAudioSec, 0);
  result.usage.realtimeUsd = realtimeUsd(result.usage.realtimeTokens, model);
  const tt = result.usage.transcriptionTokens;
  result.usage.transcriptionUsd =
    (tt.audio * PRICES.transcribe.audioIn + tt.text * PRICES.transcribe.textIn + tt.out * PRICES.transcribe.out) / 1e6;
  return result;
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function deepMerge(base: Json, patch: Json): Json {
  const out: Json = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    out[key] = isObject(value) && isObject(out[key]) ? deepMerge(out[key] as Json, value) : value;
  }
  return out;
}

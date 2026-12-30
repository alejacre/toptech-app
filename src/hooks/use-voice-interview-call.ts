'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation } from 'convex/react';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import type { VoiceCallConfig } from '@/lib/voice-interview/session-request';
import { createAudioContext, liveLevelReader, type LevelReader } from '@/lib/audio/level-meter';
import {
  REALTIME_MODEL,
  goodbyeEvents,
  openingEvents,
  timeCueItem,
  typedAnswerEvents,
  type TimeCue,
} from '@/lib/voice-interview/realtime';
import {
  candidateTurnContext,
  captionsReducer,
  initialCaptions,
  toTranscript,
  type CaptionTurn,
  type CaptionsState,
  type CandidateTurnContext,
  type TranscriptTurn,
  type TypedCaptionAction,
} from '@/components/voice-interview/lib/captions';
import {
  addResponseUsage,
  dueTimeCues,
  emptyUsage,
  endOfInterviewRequest,
  hasUsage,
  isCompletedReason,
  scheduleTimeCues,
  serverHangupReason,
  sessionErrorCode,
  type CallErrorCode,
  type EndReason,
  type RealtimeUsage,
  type ScheduledCue,
} from '@/components/voice-interview/lib/call-protocol';
import { analytics } from '@/lib/analytics';

export type { VoiceCallConfig };

/** What the interviewer is doing right now, from the Realtime events. */
export type InterviewerState = 'listening' | 'thinking' | 'speaking';

export type CallStatus = 'idle' | 'mic-denied' | 'connecting' | 'live' | 'reconnecting' | 'ending' | 'ended' | 'failed';
export type MicIssue = 'denied' | 'unavailable';
export type LevelSource = 'interviewer' | 'candidate';

export interface CallResult {
  sessionId: string | null;
  transcript: TranscriptTurn[];
  reason: EndReason;
  seconds: number;
  textFallbackUsed: boolean;
  /** The server stored the transcript; analysis can start. */
  saved: boolean;
}

const SESSION_ENDPOINT = '/api/mock-interview/voice/session';
const ICE_GATHERING_TIMEOUT_MS = 5000;
const HEARTBEAT_MS = 20_000;
/** The first heartbeat is retried this often, this many times in all, inside the server's 15 s connect timeout. */
const FIRST_BEAT_RETRY_MS = 2_000;
const FIRST_BEAT_ATTEMPTS = 6;
/** How long generated audio may take to start playing before the call counts it as silent. */
const AFTER_AUDIO_DONE_MS = 1500;
const AFTER_PLAYBACK_STOPPED_MS = 300;
const INTERVIEWER_END_CAP_MS = 8000;
/** Room for the goodbye the client asks for after a silent end_interview. */
const SILENT_END_CAP_MS = 15_000;

const MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
};

function waitForIceGathering(pc: RTCPeerConnection, timeoutMs: number): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      pc.removeEventListener('icegatheringstatechange', check);
      resolve();
    };
    const check = () => {
      if (pc.iceGatheringState === 'complete') done();
    };
    const timer = setTimeout(done, timeoutMs);
    pc.addEventListener('icegatheringstatechange', check);
  });
}

function micIssueFor(error: unknown): MicIssue {
  const name = error instanceof DOMException || error instanceof Error ? error.name : '';
  return name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'NotReadableError'
    ? 'unavailable'
    : 'denied';
}

/** A Realtime item id: at most 32 characters. */
function typedItemId(): string {
  return `typed_${Math.random().toString(36).slice(2, 12)}${Date.now().toString(36).slice(-6)}`;
}

interface UseVoiceInterviewCallOptions {
  onEnded: (result: CallResult) => void;
  /** A candidate answer is final (transcribed or typed): the live coach may react to it. */
  onCandidateTurn?: (turn: CandidateTurnContext & { sessionId: string }) => void;
}

/**
 * Owns one real-time voice interview: microphone, WebRTC peer connection to
 * the Realtime model, the `oai-events` data channel, live captions, the clock
 * and its time cues, heartbeats, and the hand-off of the transcript to Convex
 * when the call ends for any reason.
 */
export function useVoiceInterviewCall({ onEnded, onCandidateTurn }: UseVoiceInterviewCallOptions) {
  const endCall = useMutation(api.voiceInterviews.end);
  const heartbeat = useMutation(api.voiceInterviews.heartbeat);

  const [status, setStatus] = useState<CallStatus>('idle');
  const [error, setError] = useState<CallErrorCode | null>(null);
  const [micIssue, setMicIssue] = useState<MicIssue | null>(null);
  const [captions, setCaptions] = useState<CaptionTurn[]>([]);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [plannedSeconds, setPlannedSeconds] = useState(0);
  const [reservedSeconds, setReservedSeconds] = useState(0);
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);
  const [textOnly, setTextOnly] = useState(false);
  const [interviewerState, setInterviewerState] = useState<InterviewerState>('listening');
  const [sessionId, setSessionId] = useState<string | null>(null);

  const statusRef = useRef<CallStatus>('idle');
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const levelReadersRef = useRef<Record<LevelSource, LevelReader | null>>({ interviewer: null, candidate: null });

  const configRef = useRef<VoiceCallConfig | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const reservedRef = useRef(0);
  const scheduleRef = useRef<ScheduledCue[]>([]);
  const sentCuesRef = useRef<Set<TimeCue>>(new Set());
  const liveAtRef = useRef<number | null>(null);
  const openedRef = useRef(false);
  const captionsRef = useRef<CaptionsState>(initialCaptions);
  const usageRef = useRef<RealtimeUsage>(emptyUsage);
  const textFallbackRef = useRef(false);
  const attemptRef = useRef(0);

  const endRequestedRef = useRef(false);
  const playbackActiveRef = useRef(false);
  const endTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  /** Hangs up shortly after the goodbye was generated, in case it never plays. */
  const silentAudioTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clockRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const heartbeatRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const onEndedRef = useRef(onEnded);
  const onCandidateTurnRef = useRef(onCandidateTurn);
  useEffect(() => {
    onEndedRef.current = onEnded;
    onCandidateTurnRef.current = onCandidateTurn;
  });

  /** Tells the live coach about a finished answer. */
  const emitCandidateTurn = useCallback((itemId: string) => {
    const id = sessionIdRef.current;
    const context = candidateTurnContext(captionsRef.current, itemId);
    if (id && context && context.answer) onCandidateTurnRef.current?.({ ...context, sessionId: id });
  }, []);

  const moveTo = useCallback((next: CallStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const applyCaption = useCallback((event: Record<string, unknown> | TypedCaptionAction) => {
    const next = captionsReducer(captionsRef.current, event);
    if (next === captionsRef.current) return;
    captionsRef.current = next;
    setCaptions(next.turns);
  }, []);

  const send = useCallback((event: Record<string, unknown>) => {
    const channel = dcRef.current;
    if (channel?.readyState !== 'open') return false;
    channel.send(JSON.stringify(event));
    return true;
  }, []);

  const elapsedNow = useCallback(
    () => (liveAtRef.current ? Math.max(0, (Date.now() - liveAtRef.current) / 1000) : 0),
    [],
  );

  /** Stops the microphone and closes every connection. Safe to call twice. */
  const teardown = useCallback(() => {
    for (const timer of endTimersRef.current) clearTimeout(timer);
    endTimersRef.current = [];
    if (silentAudioTimerRef.current) clearTimeout(silentAudioTimerRef.current);
    silentAudioTimerRef.current = null;
    if (clockRef.current) clearInterval(clockRef.current);
    if (heartbeatRef.current) clearInterval(heartbeatRef.current);
    clockRef.current = null;
    heartbeatRef.current = null;

    const channel = dcRef.current;
    dcRef.current = null;
    if (channel) {
      channel.onmessage = null;
      channel.onclose = null;
      channel.close();
    }
    const pc = pcRef.current;
    pcRef.current = null;
    if (pc) {
      pc.onconnectionstatechange = null;
      pc.ontrack = null;
      pc.close();
    }
    micStreamRef.current?.getTracks().forEach((track) => track.stop());
    micStreamRef.current = null;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.srcObject = null;
      audioRef.current = null;
    }
    levelReadersRef.current = { interviewer: null, candidate: null };
    const ctx = audioCtxRef.current;
    audioCtxRef.current = null;
    if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => undefined);
  }, []);

  /**
   * Ends a session before the interview starts, so its reservation stops
   * counting against quota; the server may already have it marked `live`.
   * Takes the id explicitly: a stale attempt must never fall back to the
   * current call's session.
   */
  const releaseSession = useCallback(
    (reason: 'user' | 'error', sessionId: string | null) => {
      if (!sessionId) return;
      void endCall({
        sessionId: sessionId as Id<'voiceInterviewSessions'>,
        reason,
        transcript: [],
      }).catch(() => undefined);
    },
    [endCall],
  );

  const finish = useCallback(
    async (reason: EndReason) => {
      const current = statusRef.current;
      if (current !== 'live' && current !== 'reconnecting') return;
      moveTo('ending');
      const seconds = Math.round(elapsedNow());
      const transcript = toTranscript(captionsRef.current);
      const sessionId = sessionIdRef.current;
      const usage = usageRef.current;
      teardown();

      let saved = false;
      if (sessionId) {
        try {
          await endCall({
            sessionId: sessionId as Id<'voiceInterviewSessions'>,
            // The server records its own reason ('limit', 'stale') for hang-ups it caused.
            reason: reason === 'limit' ? 'error' : reason,
            transcript,
            textFallbackUsed: textFallbackRef.current,
            ...(hasUsage(usage) && { usage }),
          });
          saved = true;
        } catch (err) {
          console.error('Voice interview: could not save the call', err);
        }
      }
      analytics.voiceInterviewEnded({
        seconds,
        completed: isCompletedReason(reason),
        engine: REALTIME_MODEL,
        reason,
      });
      moveTo('ended');
      onEndedRef.current({
        sessionId,
        transcript,
        reason,
        seconds,
        textFallbackUsed: textFallbackRef.current,
        saved,
      });
    },
    [elapsedNow, endCall, moveTo, teardown],
  );

  /** Hangs up soon unless the goodbye is playing or starts to: then the end of its playback decides. */
  const finishUnlessPlaying = useCallback(() => {
    if (playbackActiveRef.current) return;
    if (silentAudioTimerRef.current) clearTimeout(silentAudioTimerRef.current);
    silentAudioTimerRef.current = setTimeout(() => void finish('interviewer'), AFTER_AUDIO_DONE_MS);
  }, [finish]);

  /** The interviewer called end_interview: hang up once her goodbye has been heard. */
  const scheduleInterviewerEnd = useCallback(() => {
    if (endRequestedRef.current) return;
    endRequestedRef.current = true;
    endTimersRef.current.push(setTimeout(() => void finish('interviewer'), INTERVIEWER_END_CAP_MS));
    finishUnlessPlaying();
  }, [finish, finishUnlessPlaying]);

  const onServerHangup = useCallback(() => {
    const current = statusRef.current;
    if (current === 'connecting') {
      teardown();
      // The server marks the session live once the call is minted; release it now.
      // Only the current attempt's connection can get here: teardown detaches older ones.
      releaseSession('error', sessionIdRef.current);
      setError('CONNECTION_FAILED');
      moveTo('failed');
      return;
    }
    if (current === 'live' || current === 'reconnecting') {
      void finish(serverHangupReason(elapsedNow(), reservedRef.current));
    }
  }, [elapsedNow, finish, moveTo, releaseSession, teardown]);

  const tick = useCallback(() => {
    const elapsed = elapsedNow();
    setElapsedSeconds(Math.floor(elapsed));
    for (const cue of dueTimeCues(scheduleRef.current, elapsed, sentCuesRef.current)) {
      if (send(timeCueItem(cue))) sentCuesRef.current.add(cue);
    }
    // The server hangs up past the reservation; do it ourselves so the transcript is saved first.
    if (reservedRef.current > 0 && elapsed >= reservedRef.current) void finish('limit');
  }, [elapsedNow, finish, send]);

  const goLive = useCallback(() => {
    if (openedRef.current) return;
    openedRef.current = true;
    const config = configRef.current;
    if (config) for (const event of openingEvents(config.language)) send(event);
    liveAtRef.current = Date.now();
    moveTo('live');
    clockRef.current = setInterval(tick, 1000);
    const sessionId = sessionIdRef.current;
    if (sessionId) {
      const args = { sessionId: sessionId as Id<'voiceInterviewSessions'> };
      const beat = () => void heartbeat(args).catch(() => undefined);
      // The first beat tells the server the call came up; without it the server
      // hangs up after 15 s, so a failed one is retried at once, not in 20 s.
      const confirm = (attempt: number) =>
        void heartbeat(args).catch(() => {
          if (attempt < FIRST_BEAT_ATTEMPTS && heartbeatRef.current) {
            setTimeout(() => confirm(attempt + 1), FIRST_BEAT_RETRY_MS);
          }
        });
      heartbeatRef.current = setInterval(beat, HEARTBEAT_MS);
      confirm(1);
    }
    analytics.mockInterviewStarted();
    if (config) {
      analytics.voiceInterviewStarted({
        language: config.language,
        interviewType: config.interviewType,
        durationMinutes: config.durationMinutes,
        company: config.company,
        liveFeedback: Boolean(config.liveFeedback),
      });
    }
  }, [heartbeat, moveTo, send, tick]);

  const handleServerEvent = useCallback(
    (event: Record<string, unknown>) => {
      switch (event.type) {
        case 'session.created':
          goLive();
          return;
        case 'response.done': {
          usageRef.current = addResponseUsage(usageRef.current, event);
          // A response without audio (a tool call) never starts playback.
          if (!playbackActiveRef.current) setInterviewerState('listening');
          const request = endOfInterviewRequest(event);
          if (!request || endRequestedRef.current) return;
          if (!request.spoke && request.callId && configRef.current) {
            // A silent end_interview: ask for the spoken goodbye first; the
            // end of that audio (or the cap) hangs up.
            for (const next of goodbyeEvents(request.callId, configRef.current.language)) send(next);
            endRequestedRef.current = true;
            endTimersRef.current.push(setTimeout(() => void finish('interviewer'), SILENT_END_CAP_MS));
            return;
          }
          scheduleInterviewerEnd();
          return;
        }
        case 'input_audio_buffer.committed':
          setInterviewerState('thinking');
          return;
        case 'response.created':
          if (!playbackActiveRef.current) setInterviewerState('thinking');
          return;
        case 'output_audio_buffer.started':
          playbackActiveRef.current = true;
          setInterviewerState('speaking');
          if (silentAudioTimerRef.current) clearTimeout(silentAudioTimerRef.current);
          silentAudioTimerRef.current = null;
          return;
        case 'output_audio_buffer.stopped':
          playbackActiveRef.current = false;
          setInterviewerState('listening');
          if (endRequestedRef.current) {
            endTimersRef.current.push(setTimeout(() => void finish('interviewer'), AFTER_PLAYBACK_STOPPED_MS));
          }
          return;
        case 'output_audio_buffer.cleared':
          // The candidate talked over her: what was left will not play.
          playbackActiveRef.current = false;
          if (endRequestedRef.current) finishUnlessPlaying();
          return;
        case 'response.output_audio.done':
          // Generated, not heard yet.
          if (endRequestedRef.current) finishUnlessPlaying();
          return;
        case 'error':
          console.warn('Voice interview: realtime error event', event.error);
          return;
        case 'conversation.item.input_audio_transcription.completed':
          applyCaption(event);
          if (typeof event.item_id === 'string') emitCandidateTurn(event.item_id);
          return;
        default:
          applyCaption(event);
      }
    },
    [applyCaption, emitCandidateTurn, finish, finishUnlessPlaying, goLive, scheduleInterviewerEnd, send],
  );

  const start = useCallback(
    async (config: VoiceCallConfig, options: { textOnly?: boolean } = {}) => {
      const current = statusRef.current;
      if (current !== 'idle' && current !== 'mic-denied' && current !== 'failed' && current !== 'ended') return;
      const attempt = ++attemptRef.current;
      const stale = () => attempt !== attemptRef.current;
      // The session this attempt minted: the only one it may release.
      let mintedSessionId: string | null = null;

      // Fresh call state.
      configRef.current = config;
      sessionIdRef.current = null;
      openedRef.current = false;
      liveAtRef.current = null;
      endRequestedRef.current = false;
      playbackActiveRef.current = false;
      sentCuesRef.current = new Set();
      usageRef.current = emptyUsage;
      captionsRef.current = initialCaptions;
      textFallbackRef.current = Boolean(options.textOnly);
      setCaptions([]);
      setElapsedSeconds(0);
      setError(null);
      setMuted(false);
      mutedRef.current = false;
      setTextOnly(Boolean(options.textOnly));
      setInterviewerState('listening');
      setSessionId(null);
      moveTo('connecting');

      // Created inside the click that started the call, so the browser lets it play.
      const ctx = createAudioContext();
      audioCtxRef.current = ctx;
      void ctx?.resume().catch(() => undefined);

      let mic: MediaStream | null = null;
      if (!options.textOnly) {
        try {
          mic = await navigator.mediaDevices.getUserMedia(MIC_CONSTRAINTS);
        } catch (err) {
          if (stale()) return;
          teardown();
          setMicIssue(micIssueFor(err));
          moveTo('mic-denied');
          return;
        }
        if (stale()) {
          mic.getTracks().forEach((track) => track.stop());
          return;
        }
        setMicIssue(null);
      }
      micStreamRef.current = mic;

      try {
        // Stored at once: teardown() (also run on unmount) closes it.
        pcRef.current = new RTCPeerConnection();
        const pc = pcRef.current;

        const audio = new Audio();
        audio.autoplay = true;
        audioRef.current = audio;
        pc.ontrack = (trackEvent) => {
          const [stream] = trackEvent.streams;
          if (!stream) return;
          audio.srcObject = stream;
          void audio.play().catch(() => undefined);
          if (ctx) levelReadersRef.current.interviewer = liveLevelReader(ctx, stream);
        };

        if (mic) {
          for (const track of mic.getTracks()) pc.addTrack(track, mic);
          if (ctx) levelReadersRef.current.candidate = liveLevelReader(ctx, mic);
        } else {
          // No microphone: still receive the interviewer's voice.
          pc.addTransceiver('audio', { direction: 'recvonly' });
        }

        const channel = pc.createDataChannel('oai-events');
        dcRef.current = channel;
        channel.onmessage = (message) => {
          try {
            handleServerEvent(JSON.parse(String(message.data)) as Record<string, unknown>);
          } catch {
            // Ignore malformed frames.
          }
        };
        channel.onclose = () => onServerHangup();

        pc.onconnectionstatechange = () => {
          const state = pc.connectionState;
          if (state === 'disconnected' && statusRef.current === 'live') moveTo('reconnecting');
          if (state === 'connected' && statusRef.current === 'reconnecting') moveTo('live');
          if (state === 'failed' || state === 'closed') onServerHangup();
        };

        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await waitForIceGathering(pc, ICE_GATHERING_TIMEOUT_MS);
        if (stale()) return;

        const response = await fetch(SESSION_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sdp: pc.localDescription?.sdp ?? offer.sdp, ...config }),
        });
        if (!response.ok) {
          const errorBody: unknown = await response.json().catch(() => null);
          if (stale()) return;
          const code = sessionErrorCode(response.status, errorBody);
          if (code === 'NO_MINUTES') analytics.voiceInterviewMinutesExhausted();
          teardown();
          setError(code);
          moveTo('failed');
          return;
        }

        const body: unknown = await response.json();
        const session = body as { sessionId?: unknown; sdp: string; reservedSeconds: number; plannedSeconds: number };
        mintedSessionId = typeof session.sessionId === 'string' && session.sessionId ? session.sessionId : null;
        if (stale()) {
          // Left while the call was being minted: the server already marked it live.
          releaseSession('user', mintedSessionId);
          return;
        }
        sessionIdRef.current = mintedSessionId;
        setSessionId(mintedSessionId);
        reservedRef.current = session.reservedSeconds;
        scheduleRef.current = scheduleTimeCues(session.plannedSeconds);
        setPlannedSeconds(session.plannedSeconds);
        setReservedSeconds(session.reservedSeconds);
        await pc.setRemoteDescription({ type: 'answer', sdp: session.sdp });
      } catch (err) {
        if (stale()) return;
        console.error('Voice interview: connection failed', err);
        teardown();
        releaseSession('error', mintedSessionId);
        setError('CONNECTION_FAILED');
        moveTo('failed');
      }
    },
    [handleServerEvent, moveTo, onServerHangup, releaseSession, teardown],
  );

  /** Leaves the call before the interview started (still connecting or blocked mic). */
  const cancel = useCallback(() => {
    attemptRef.current++;
    teardown();
    releaseSession('user', sessionIdRef.current);
    sessionIdRef.current = null;
    moveTo('idle');
  }, [moveTo, releaseSession, teardown]);

  const end = useCallback((reason: EndReason = 'user') => void finish(reason), [finish]);

  const toggleMute = useCallback(() => {
    const stream = micStreamRef.current;
    if (!stream) return;
    const nextMuted = !mutedRef.current;
    mutedRef.current = nextMuted;
    for (const track of stream.getAudioTracks()) track.enabled = !nextMuted;
    setMuted(nextMuted);
  }, []);

  const sendTyped = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean) return false;
      const id = typedItemId();
      const [create, ...rest] = typedAnswerEvents(clean);
      const item = { ...(create.item as Record<string, unknown>), id };
      if (!send({ ...create, item })) return false;
      for (const event of rest) send(event);
      applyCaption({ type: 'local.typed', id, text: clean });
      setInterviewerState('thinking');
      emitCandidateTurn(id);
      if (!textFallbackRef.current) analytics.voiceInterviewTextFallbackUsed();
      textFallbackRef.current = true;
      return true;
    },
    [applyCaption, emitCandidateTurn, send],
  );

  /** Current loudness 0-1 of one side of the call, for the speaking indicator. */
  const getLevel = useCallback((source: LevelSource) => levelReadersRef.current[source]?.() ?? 0, []);

  // Leaving the page (or this screen) ends a live call and releases one still connecting;
  // the server watchdog closes anything that slips through.
  const leave = useCallback(() => {
    if (statusRef.current === 'connecting') cancel();
    else void finish('user');
  }, [cancel, finish]);
  const leaveRef = useRef(leave);
  useEffect(() => {
    leaveRef.current = leave;
  });
  useEffect(() => {
    const onLeave = () => leaveRef.current();
    window.addEventListener('pagehide', onLeave);
    return () => {
      window.removeEventListener('pagehide', onLeave);
      onLeave();
      teardown();
    };
  }, [teardown]);

  return {
    status,
    error,
    micIssue,
    captions,
    elapsedSeconds,
    plannedSeconds,
    reservedSeconds,
    muted,
    textOnly,
    interviewerState,
    sessionId,
    start,
    cancel,
    end,
    toggleMute,
    sendTyped,
    getLevel,
  };
}

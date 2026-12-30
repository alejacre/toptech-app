'use client';

import { useState, useReducer, useRef, useCallback, useEffect, useSyncExternalStore } from 'react';
import { useMutation, useConvex } from 'convex/react';
import { m, AnimatePresence } from 'framer-motion';
import { AlertCircle, Volume2, Loader2, Square, ChevronDown } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { collapsibleSection, fadeInDown } from '@/lib/constants/animations';
import { getIntlLocale } from '@/lib/utils/locale';
import { transcriptionResultSchema } from '@/lib/validations/mock-interview';
import { analyzeFluency } from '@/lib/ai/utils/fluency';
import { speechIntervals, type LevelSample } from '@/lib/ai/utils/speech-intervals';
import { startLevelMeter, type LevelMeter } from '@/lib/audio/level-meter';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { reducer, initialState } from './use-interview-input-reducer';
import { VoiceInputCard } from './voice-input-card';
import { TextInputCard } from './text-input-card';
import type { InterviewQuestion } from '@/lib/ai/prompts/mock-interview/types';
import type { VoiceMeta } from './voice-meta';
import { TRANSCRIPTION_MAX_SECONDS } from '../../../convex/lib/transcriptionLimits';

interface InterviewInputProps {
  question: InterviewQuestion;
  onSubmit: (response: string, method: 'voice' | 'text', voiceMeta?: VoiceMeta) => void;
  /** The parent is saving the answer: blocks a second submit. */
  isSubmitting?: boolean;
  submitLabel?: string;
  minChars?: number;
}

// Browser capability, read once on the client; the server assumes support so
// the voice card is the hydrated default. Recording is what a voice answer
// needs (the hosted transcription writes the answer); Web Speech, where the
// browser has it (not Firefox), only adds a live caption while recording.
const emptySubscribe = () => () => {};
const getRecordingSupported = () => !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
const getServerRecordingSupported = () => true;
const speechRecognitionApi = (): SpeechRecognitionConstructor | undefined =>
  window.SpeechRecognition || window.webkitSpeechRecognition;

// Errors after which restarting Web Speech can only fail again.
const FATAL_SPEECH_ERRORS = new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported']);
// Consecutive automatic restarts with no speech heard before the live
// transcript pauses (the audio keeps recording). Each waits longer than the
// last: 0, 0.5, 1, 2, 4 s, then 8 s, about 40 s of silence in all.
const MAX_SPEECH_RESTARTS = 8;
const speechRestartDelay = (attempt: number) => (attempt === 0 ? 0 : Math.min(500 * 2 ** (attempt - 1), 8000));

const BAR_RANDOMS = Array.from({ length: 20 }, (_, i) => ({
  id: i,
  height: Math.random() * 32 + 8,
  duration: 0.5 + Math.random() * 0.5,
}));

/**
 * Tear down a question-playback Audio element: drop its listeners (so an
 * orphaned element can't dispatch later) and pause it. Clears the ref in place.
 */
function teardownQuestionAudio(ref: { current: HTMLAudioElement | null }): void {
  const audio = ref.current;
  ref.current = null;
  if (audio) {
    audio.onended = null;
    audio.onerror = null;
    audio.pause();
  }
}

export function InterviewInput({
  question,
  onSubmit,
  isSubmitting = false,
  submitLabel,
  minChars = 50,
}: InterviewInputProps) {
  const locale = useLocale();
  const t = useTranslations('tools.mockInterview.input');
  const [state, dispatch] = useReducer(reducer, initialState);
  const recordingSupported = useSyncExternalStore(emptySubscribe, getRecordingSupported, getServerRecordingSupported);
  // Set per recording: whether this one shows a live caption.
  const [liveCaption, setLiveCaption] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const questionAudioRef = useRef<HTMLAudioElement | null>(null);
  // Microphone loudness while recording: the fluency metrics' only timing source,
  // since the hosted transcription returns no timestamps.
  const levelMeterRef = useRef<LevelMeter | null>(null);
  const levelSamplesRef = useRef<LevelSample[] | null>(null);
  // Bumped by every start, cancel and unmount: a getUserMedia() that resolves
  // for an older attempt is stale and its stream is stopped, not used.
  const recordAttemptRef = useRef(0);
  const startingRef = useRef(false);
  const speechRestartRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Web Speech stopped for good while the audio still records: say so.
  const [transcriptPaused, setTranscriptPaused] = useState(false);
  // Re-entrancy guard: a voice submit is async (upload + transcribe), so block
  // a second submit until the first resolves (prevents duplicate analyses).
  const submittingRef = useRef(false);
  const [ttsLoading, setTtsLoading] = useState(false);
  const [ttsAvailable, setTtsAvailable] = useState(true);
  // Text input is collapsed by default to nudge users toward voice; the
  // divider acts as a toggle that reveals the textarea fallback. Without
  // recording, text is the only path, so it is always revealed.
  const [textInputToggled, setTextInputToggled] = useState(false);
  const showTextInput = textInputToggled || !recordingSupported;

  const generateAudioUploadUrl = useMutation(api.mockInterviews.generateAudioUploadUrl);
  const convex = useConvex();

  const resolvedSubmitLabel = submitLabel ?? t('analyzeResponse');

  useEffect(() => {
    return () => {
      recordAttemptRef.current += 1;
      if (timerRef.current) clearInterval(timerRef.current);
      if (speechRestartRef.current) clearTimeout(speechRestartRef.current);
      // Null the ref before stop() so the onend handler's guard prevents a
      // re-entrant stopRecording() (and a dispatch after unmount).
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      if (rec) rec.stop();
      if (mediaRecorderRef.current?.state === 'recording') {
        mediaRecorderRef.current.stop();
      }
      levelMeterRef.current?.stop();
      levelMeterRef.current = null;
      teardownQuestionAudio(questionAudioRef);
    };
  }, []);

  // Stop any question playback when the question changes (e.g. next follow-up).
  useEffect(() => {
    teardownQuestionAudio(questionAudioRef);
    dispatch({ type: 'STOP_SPEAKING' });
  }, [question.question]);

  const stopRecording = useCallback(() => {
    recordAttemptRef.current += 1;
    if (speechRestartRef.current) clearTimeout(speechRestartRef.current);
    speechRestartRef.current = null;
    setTranscriptPaused(false);
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }

    const recognition = recognitionRef.current;
    recognitionRef.current = null;
    if (recognition) recognition.stop();

    if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
    levelMeterRef.current?.stop();
    levelMeterRef.current = null;
    levelSamplesRef.current = null;

    dispatch({ type: 'STOP_RECORDING' });
  }, []);

  const startRecording = useCallback(async () => {
    // One microphone request at a time (double tap on the record button).
    if (startingRef.current || mediaRecorderRef.current?.state === 'recording') return;
    const attempt = ++recordAttemptRef.current;
    dispatch({ type: 'SET_ERROR', error: null });

    try {
      if (!getRecordingSupported()) {
        dispatch({ type: 'SET_ERROR', error: t('errors.noAudioSupport') });
        return;
      }
      const SpeechRecognitionAPI = speechRecognitionApi();

      // Get audio stream
      startingRef.current = true;
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } finally {
        startingRef.current = false;
      }
      if (attempt !== recordAttemptRef.current) {
        // Cancelled or unmounted while the permission prompt was open.
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      try {
        // Setup media recorder — prefer opus in webm; fall back to the UA default
        // so the blob is always captured (#1). The blob is later uploaded and
        // transcribed by hosted Whisper.
        const preferredType = 'audio/webm;codecs=opus';
        const mediaRecorder = MediaRecorder.isTypeSupported?.(preferredType)
          ? new MediaRecorder(stream, { mimeType: preferredType })
          : new MediaRecorder(stream);
        mediaRecorderRef.current = mediaRecorder;
        audioChunksRef.current = [];

        mediaRecorder.ondataavailable = (event) => {
          if (event.data.size > 0) audioChunksRef.current.push(event.data);
        };

        mediaRecorder.onstop = () => {
          stream.getTracks().forEach((track) => track.stop());
        };

        const recognition = SpeechRecognitionAPI ? new SpeechRecognitionAPI() : null;
        recognitionRef.current = recognition;
        if (recognition) attachLiveCaption(recognition);
        setLiveCaption(recognition !== null);

        mediaRecorder.start();
        recognition?.start();
        levelSamplesRef.current = null;
        levelMeterRef.current = startLevelMeter(stream);
        setTranscriptPaused(false);
        dispatch({ type: 'START_RECORDING' });

        timerRef.current = setInterval(() => {
          dispatch({ type: 'TICK' });
        }, 1000);
      } catch (setupErr) {
        levelMeterRef.current?.stop();
        levelMeterRef.current = null;
        stream.getTracks().forEach((track) => track.stop());
        throw setupErr;
      }
    } catch (err) {
      console.error('Recording error:', err);

      const errorMessage =
        err instanceof Error && err.name === 'NotAllowedError'
          ? t('errors.micPermissionDenied')
          : t('errors.recordingError');

      dispatch({ type: 'SET_ERROR', error: errorMessage });
    }

    /** Web Speech writes the live caption; the hosted transcription writes the answer. */
    function attachLiveCaption(recognition: SpeechRecognition) {
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = getIntlLocale(locale);

      let finalTranscript = '';
      // Web Speech ends on its own (silence, network, ~60 s cap) while the
      // user is still talking. Only the user stops the recording, so an
      // automatic end restarts recognition and keeps the transcript; a fatal
      // error or a restart loop leaves the audio recording (Whisper) running.
      let speechFatal = false;
      let restartsWithoutResult = 0;
      const pauseTranscript = () => {
        recognitionRef.current = null;
        setTranscriptPaused(true);
      };

      recognition.onresult = (event: SpeechRecognitionEvent) => {
        restartsWithoutResult = 0;
        let interimTranscript = '';

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          const transcript = result[0].transcript;

          if (result.isFinal) {
            finalTranscript += transcript + ' ';
          } else {
            interimTranscript += transcript;
          }
        }

        const fullTranscript = finalTranscript + interimTranscript;
        dispatch({ type: 'SET_TRANSCRIPT', text: fullTranscript });
      };

      recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
        console.error('Speech recognition error:', event.error);

        if (FATAL_SPEECH_ERRORS.has(event.error)) speechFatal = true;
        if (event.error !== 'no-speech' && event.error !== 'aborted') {
          dispatch({ type: 'SET_ERROR', error: t('errors.speechRecognitionError') });
        }
      };

      recognition.onend = () => {
        if (recognitionRef.current !== recognition) return; // stopped by the user
        if (speechFatal || restartsWithoutResult >= MAX_SPEECH_RESTARTS) {
          pauseTranscript();
          return;
        }
        const delay = speechRestartDelay(restartsWithoutResult);
        restartsWithoutResult += 1;
        speechRestartRef.current = setTimeout(() => {
          speechRestartRef.current = null;
          if (recognitionRef.current !== recognition) return; // stopped meanwhile
          try {
            recognition.start();
          } catch (restartErr) {
            console.warn('Speech recognition restart failed:', restartErr);
            pauseTranscript();
          }
        }, delay);
      };
    }
  }, [locale, t]);

  /**
   * Stop the active MediaRecorder and resolve with the assembled audio blob
   * once its final chunk has flushed. Resolves null if no recorder/chunks
   * (e.g. unsupported UA), so the caller degrades to Web Speech.
   */
  const stopRecorderAndGetBlob = useCallback((): Promise<Blob | null> => {
    levelSamplesRef.current = levelMeterRef.current?.stop() ?? null;
    levelMeterRef.current = null;
    const recorder = mediaRecorderRef.current;
    if (!recorder || recorder.state === 'inactive') {
      const chunks = audioChunksRef.current;
      return Promise.resolve(chunks.length ? new Blob(chunks, { type: chunks[0].type }) : null);
    }

    return new Promise<Blob | null>((resolve) => {
      const stream = recorder.stream;
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        const chunks = audioChunksRef.current;
        resolve(chunks.length ? new Blob(chunks, { type: chunks[0].type || recorder.mimeType }) : null);
      };
      try {
        recorder.stop();
      } catch (err) {
        // A synchronous stop() failure must not hang the submit Promise.
        console.warn('MediaRecorder stop failed:', err);
        stream.getTracks().forEach((track) => track.stop());
        const chunks = audioChunksRef.current;
        resolve(chunks.length ? new Blob(chunks, { type: chunks[0].type || recorder.mimeType }) : null);
      }
    });
  }, []);

  const handleSubmitVoice = useCallback(async () => {
    // Block a second submit while the first is still uploading/transcribing,
    // and ignore submits when not actively recording (e.g. after cancel) (#2).
    if (submittingRef.current || state.mode !== 'recording') return;
    submittingRef.current = true;

    try {
      // Finalize Web Speech (the fallback transcript) and the timer first.
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      const recognition = recognitionRef.current;
      recognitionRef.current = null;
      if (recognition) recognition.stop();

      const webSpeechTranscript = state.transcript.trim();

      // Capture the recorded audio blob (may be null on unsupported UAs).
      const audioBlob = await stopRecorderAndGetBlob();

      // Default to the Web Speech transcript; upgrade to Whisper when possible.
      let finalTranscript = webSpeechTranscript;
      const voiceMeta: VoiceMeta = { transcriptSource: 'webspeech' };

      // Whisper is metered and capped server-side (5 min per answer); a longer
      // recording keeps the Web Speech transcript instead of being refused.
      const recordedSeconds = state.recordingTime;
      let transcriptionFailed = !(audioBlob && audioBlob.size > 0 && recordedSeconds <= TRANSCRIPTION_MAX_SECONDS);
      if (!transcriptionFailed && audioBlob) {
        dispatch({ type: 'START_TRANSCRIBING' });
        try {
          const uploadUrl = await generateAudioUploadUrl();
          const uploadRes = await fetch(uploadUrl, {
            method: 'POST',
            headers: { 'Content-Type': audioBlob.type || 'audio/webm' },
            body: audioBlob,
          });
          if (!uploadRes.ok) throw new Error('audio upload failed');
          const { storageId } = (await uploadRes.json()) as { storageId: Id<'_storage'> };

          const raw = await convex.action(api.transcription.transcribeAudio, {
            storageId,
            locale,
            durationSeconds: recordedSeconds,
          });
          const parsed = transcriptionResultSchema.parse(raw);
          const whisperTranscript = parsed.transcript.trim();

          // The server deletes the audio once transcribed; prefer Whisper text when it is usable.
          if (whisperTranscript.length >= minChars) {
            finalTranscript = whisperTranscript;
            // 'whisper' means the hosted transcript; the literal stays for stored rows.
            voiceMeta.transcriptSource = 'whisper';
            // gpt-transcribe returns no timestamps, so the timing comes from the speech
            // measured while recording. Server segments, if a deploy still sends them, win.
            const segments =
              parsed.segments.length > 0
                ? parsed.segments
                : speechIntervals(levelSamplesRef.current ?? []).map((interval) => ({ ...interval, text: '' }));
            voiceMeta.transcriptSegments = segments;
            voiceMeta.asrLatencyMs = parsed.latencyMs;
            // Deterministic fluency metrics (#2) — only when speech was measured.
            if (segments.length > 0) {
              voiceMeta.fluencyMetrics = analyzeFluency(whisperTranscript, segments, locale);
            }
          }
        } catch (err) {
          // The live caption, if any, is the fallback; without one the user is told below.
          console.warn('Hosted transcription failed, using Web Speech transcript:', err);
          transcriptionFailed = true;
        }
      }

      dispatch({ type: 'STOP_RECORDING' });

      if (finalTranscript.length >= minChars) {
        onSubmit(finalTranscript, 'voice', voiceMeta);
      } else {
        dispatch({
          type: 'SET_ERROR',
          error: transcriptionFailed ? t('errors.speechRecognitionError') : t('errors.tooShortVoice'),
        });
      }
    } finally {
      submittingRef.current = false;
    }
  }, [
    state.mode,
    state.transcript,
    state.recordingTime,
    stopRecorderAndGetBlob,
    generateAudioUploadUrl,
    convex,
    locale,
    minChars,
    onSubmit,
    t,
  ]);

  // Without a working live caption the hosted transcription is the only transcript, and it
  // takes at most TRANSCRIPTION_MAX_SECONDS: submit at the cap instead of losing the answer.
  const reachedTranscriptionCap =
    state.mode === 'recording' &&
    (!liveCaption || transcriptPaused) &&
    state.recordingTime >= TRANSCRIPTION_MAX_SECONDS;
  useEffect(() => {
    if (reachedTranscriptionCap) void handleSubmitVoice();
  }, [reachedTranscriptionCap, handleSubmitVoice]);

  const handleSubmitText = useCallback(() => {
    const trimmedText = state.textResponse.trim();
    const isValidLength = trimmedText.length >= minChars;

    if (isValidLength) {
      onSubmit(trimmedText, 'text');
    } else {
      dispatch({ type: 'SET_ERROR', error: t('errors.tooShortText', { min: minChars }) });
    }
  }, [state.textResponse, onSubmit, minChars, t]);

  /** Stop the interviewer's spoken question, if playing. */
  const stopQuestionAudio = useCallback(() => {
    teardownQuestionAudio(questionAudioRef);
    dispatch({ type: 'STOP_SPEAKING' });
  }, []);

  /**
   * Play the interviewer's question as audio (#4). Synthesizes via the cached
   * TTS action and plays it; toggles off if already speaking. Degrades to
   * text-only (hides the control) if TTS is unavailable.
   */
  const playQuestion = useCallback(async () => {
    if (state.mode === 'speaking') {
      stopQuestionAudio();
      return;
    }
    if (state.mode !== 'idle') return; // never interrupt recording/transcribing

    setTtsLoading(true);
    try {
      const { url } = await convex.action(api.tts.synthesizeQuestion, {
        question: question.question,
        locale,
      });
      const audio = new Audio(url);
      questionAudioRef.current = audio;
      audio.onended = () => dispatch({ type: 'STOP_SPEAKING' });
      audio.onerror = () => dispatch({ type: 'STOP_SPEAKING' });
      dispatch({ type: 'START_SPEAKING' });
      await audio.play();
    } catch (err) {
      // TTS is a progressive enhancement: hide the control, never block.
      console.warn('Question TTS unavailable:', err);
      setTtsAvailable(false);
      dispatch({ type: 'STOP_SPEAKING' });
    } finally {
      setTtsLoading(false);
    }
  }, [state.mode, stopQuestionAudio, convex, question.question, locale]);

  return (
    <div className="space-y-6">
      <div className="bg-secondary/50 rounded-lg p-4 sm:p-6">
        <p className="text-foreground leading-relaxed">{question.question}</p>
        <div className="flex items-center justify-between gap-2 mt-3">
          <span className="text-sm text-muted-foreground">
            {t('suggestedTime')} {question.suggestedTime}
          </span>
          {ttsAvailable && (
            <Button
              onClick={playQuestion}
              disabled={ttsLoading || state.mode === 'recording' || state.mode === 'transcribing'}
              variant="ghost"
              size="sm"
              className="gap-1.5 text-muted-foreground hover:text-foreground"
              aria-label={state.mode === 'speaking' ? t('stopListen') : t('listen')}
            >
              {ttsLoading ? (
                <Loader2 className="size-4 animate-spin" />
              ) : state.mode === 'speaking' ? (
                <Square className="size-4" />
              ) : (
                <Volume2 className="size-4" />
              )}
              {state.mode === 'speaking' ? t('stopListen') : t('listen')}
            </Button>
          )}
        </div>
      </div>

      <AnimatePresence>
        {state.error && (
          <m.div
            {...fadeInDown}
            exit={{ opacity: 0, y: -10 }}
            className="flex items-center gap-2 p-3 rounded-lg bg-destructive/10 text-destructive text-sm"
          >
            <AlertCircle className="size-4 flex-shrink-0" />
            <span>{state.error}</span>
          </m.div>
        )}
      </AnimatePresence>

      {state.mode === 'recording' && transcriptPaused && (
        <p role="status" className="text-xs text-muted-foreground">
          {t('transcriptPaused')}
        </p>
      )}

      <VoiceInputCard
        mode={state.mode}
        transcript={state.transcript}
        recordingTime={state.recordingTime}
        barRandoms={BAR_RANDOMS}
        isSubmitting={isSubmitting}
        submitLabel={resolvedSubmitLabel}
        minChars={minChars}
        recordingSupported={recordingSupported}
        requireCaption={liveCaption && !transcriptPaused}
        onStartRecording={startRecording}
        onCancelRecording={stopRecording}
        onVoiceSubmit={handleSubmitVoice}
      />

      <div className="relative">
        <div className="absolute inset-0 flex items-center" aria-hidden="true">
          <div className="w-full border-t border-border" />
        </div>
        <div className="relative flex justify-center">
          <button
            type="button"
            onClick={() => setTextInputToggled((v) => !v)}
            aria-expanded={showTextInput}
            className="flex items-center gap-1.5 bg-background px-3 text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            {t('orWriteResponse')}
            <ChevronDown className={cn('size-3.5 transition-transform duration-200', showTextInput && 'rotate-180')} />
          </button>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {showTextInput && (
          <m.div {...collapsibleSection} className="overflow-hidden">
            <TextInputCard
              textResponse={state.textResponse}
              onChange={(text) => dispatch({ type: 'SET_TEXT', text })}
              onSubmit={handleSubmitText}
              isSubmitting={isSubmitting}
              disabled={state.mode === 'recording' || state.mode === 'transcribing'}
              minChars={minChars}
              submitLabel={resolvedSubmitLabel}
            />
          </m.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// SpeechRecognition types
interface SpeechRecognitionEvent extends Event {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultList;
}

interface SpeechRecognitionResultList {
  readonly length: number;
  item(index: number): SpeechRecognitionResult;
  [index: number]: SpeechRecognitionResult;
}

interface SpeechRecognitionResult {
  readonly isFinal: boolean;
  readonly length: number;
  item(index: number): SpeechRecognitionAlternative;
  [index: number]: SpeechRecognitionAlternative;
}

interface SpeechRecognitionAlternative {
  readonly transcript: string;
  readonly confidence: number;
}

interface SpeechRecognitionErrorEvent extends Event {
  readonly error: string;
}

interface SpeechRecognition extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

interface SpeechRecognitionConstructor {
  new (): SpeechRecognition;
}

declare global {
  interface Window {
    SpeechRecognition: SpeechRecognitionConstructor;
    webkitSpeechRecognition: SpeechRecognitionConstructor;
  }
}

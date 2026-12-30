// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  addResponseUsage,
  dueTimeCues,
  emptyUsage,
  formatClock,
  hasUsage,
  isCompletedReason,
  endOfInterviewRequest,
  scheduleTimeCues,
  serverHangupReason,
  sessionErrorCode,
} from '@/components/voice-interview/lib/call-protocol';
import { type TimeCue } from '@/lib/voice-interview/realtime';

describe('time cues', () => {
  it('asks for the last question 90 s before the planned end and closes when time is up', () => {
    expect(scheduleTimeCues(900)).toEqual([
      { cue: 'two_minutes_left', atSeconds: 810 },
      { cue: 'time_up', atSeconds: 900 },
    ]);
  });

  it('skips the two-minute warning on very short calls', () => {
    expect(scheduleTimeCues(150)).toEqual([{ cue: 'time_up', atSeconds: 150 }]);
    expect(scheduleTimeCues(151).map((item) => item.cue)).toEqual(['two_minutes_left', 'time_up']);
    expect(scheduleTimeCues(0)).toEqual([]);
  });

  it('sends each cue once, when its time has come', () => {
    const schedule = scheduleTimeCues(600);
    const sent = new Set<TimeCue>();
    expect(dueTimeCues(schedule, 100, sent)).toEqual([]);
    expect(dueTimeCues(schedule, 500, sent)).toEqual([]);
    expect(dueTimeCues(schedule, 510, sent)).toEqual(['two_minutes_left']);
    sent.add('two_minutes_left');
    expect(dueTimeCues(schedule, 520, sent)).toEqual([]);
    expect(dueTimeCues(schedule, 600, sent)).toEqual(['time_up']);
    // A frozen tab catches up with both at once, in order.
    expect(dueTimeCues(schedule, 700, new Set())).toEqual(['two_minutes_left', 'time_up']);
  });
});

describe('usage', () => {
  it('sums the token details of every response', () => {
    const event = {
      type: 'response.done',
      response: {
        usage: {
          input_token_details: { audio_tokens: 100, text_tokens: 20, cached_tokens: 5 },
          output_token_details: { audio_tokens: 300, text_tokens: 40 },
        },
      },
    };
    const total = addResponseUsage(addResponseUsage(emptyUsage, event), event);
    expect(total).toEqual({
      inputAudioTokens: 200,
      inputTextTokens: 40,
      cachedTokens: 10,
      outputAudioTokens: 600,
      outputTextTokens: 80,
    });
    expect(hasUsage(total)).toBe(true);
  });

  it('tolerates responses without usage', () => {
    expect(addResponseUsage(emptyUsage, { type: 'response.done' })).toEqual(emptyUsage);
    expect(hasUsage(emptyUsage)).toBe(false);
  });
});

describe('end reasons', () => {
  it('treats a hang-up near the reserved time as the limit, earlier as an error', () => {
    expect(serverHangupReason(1016, 1020)).toBe('limit');
    expect(serverHangupReason(300, 1020)).toBe('error');
  });

  it('counts only natural endings as completed', () => {
    expect(isCompletedReason('interviewer')).toBe(true);
    expect(isCompletedReason('limit')).toBe(true);
    expect(isCompletedReason('user')).toBe(false);
    expect(isCompletedReason('error')).toBe(false);
  });
});

describe('sessionErrorCode', () => {
  it('maps the session route errors', () => {
    expect(sessionErrorCode(402, { error: 'NO_MINUTES' })).toBe('NO_MINUTES');
    expect(sessionErrorCode(429, { error: 'RATE_LIMITED' })).toBe('RATE_LIMITED');
    expect(sessionErrorCode(503, { error: 'REALTIME_UNAVAILABLE' })).toBe('REALTIME_UNAVAILABLE');
    expect(sessionErrorCode(502, null)).toBe('REALTIME_UNAVAILABLE');
    expect(sessionErrorCode(401, null)).toBe('UNAUTHORIZED');
    expect(sessionErrorCode(409, { error: 'INVALID_STATE' })).toBe('UNKNOWN');
    expect(sessionErrorCode(500, { error: 'SERVER_ERROR' })).toBe('UNKNOWN');
    expect(sessionErrorCode(503, { error: 'AI_DISABLED' })).toBe('REALTIME_UNAVAILABLE');
  });

  it('reads the code before the status, so a blocked account is not told to sign in again', () => {
    expect(sessionErrorCode(403, { error: 'BLOCKED' })).toBe('UNKNOWN');
    expect(sessionErrorCode(403, { success: false, error: 'Origen no permitido' })).toBe('UNAUTHORIZED');
    expect(sessionErrorCode(429, { success: false, error: 'Demasiadas solicitudes.' })).toBe('RATE_LIMITED');
  });
});

describe('formatClock', () => {
  it('formats minutes and seconds', () => {
    expect(formatClock(0)).toBe('00:00');
    expect(formatClock(75.9)).toBe('01:15');
    expect(formatClock(1200)).toBe('20:00');
    expect(formatClock(-3)).toBe('00:00');
  });
});

describe('endOfInterviewRequest', () => {
  const call = { type: 'function_call', name: 'end_interview', call_id: 'call_1' };
  const spoken = { type: 'message', content: [{ type: 'output_audio', transcript: 'Gracias, hemos terminado.' }] };

  it('reports whether the closing turn was spoken', () => {
    expect(endOfInterviewRequest({ response: { output: [spoken, call] } })).toEqual({ callId: 'call_1', spoke: true });
    expect(endOfInterviewRequest({ response: { output: [call] } })).toEqual({ callId: 'call_1', spoke: false });
  });

  it('ignores responses without the end call', () => {
    expect(endOfInterviewRequest({ response: { output: [spoken] } })).toBeNull();
  });
});

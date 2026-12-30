import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type AuthContext } from '@/lib/api/with-auth';
import { convexErrorCode } from '@/lib/api/utils';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { loadInterviewerContext, type CvSource } from '@/lib/voice-interview/context';
import { buildVoiceInterviewerPrompt } from '@/lib/ai/prompts/mock-interview/voice-interviewer';
import { buildRealtimeSession } from '@/lib/voice-interview/realtime';
import { createRealtimeCall, voiceAiUnavailable } from '@/lib/voice-interview/openai';
import { VOICE_RATE_LIMITS } from '@/lib/voice-interview/rate-limits';
import { isVoiceErrorCode, VOICE_ERROR_STATUS, voiceSessionRequestSchema } from '@/lib/voice-interview/session-request';
import { api } from '../../../../../../convex/_generated/api';
import type { Id } from '../../../../../../convex/_generated/dataModel';

export const maxDuration = 30;

async function handler(request: NextRequest, auth: AuthContext): Promise<Response> {
  const bridgeSecret = process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  // Before the reservation, so no minutes are held. The client shows its
  // "voice service unavailable" copy for any 503.
  const unavailable = voiceAiUnavailable();
  if (unavailable) {
    return NextResponse.json(
      { error: unavailable === 'NO_KEY' ? 'REALTIME_UNAVAILABLE' : unavailable },
      { status: 503 },
    );
  }

  const parsed = voiceSessionRequestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'INVALID_REQUEST' }, { status: 400 });
  const data = parsed.data;
  const jobApplicationId = data.jobApplicationId as Id<'jobApplications'> | undefined;

  // Ownership is the user-scoped queries' and is re-checked by `reserve`. The
  // onboarding profile and every TOPTECH insight stay out of this prompt.
  const context = await loadInterviewerContext(auth.convex, {
    company: data.company,
    companyName: data.companyName,
    cvSource: data.cv as CvSource | undefined,
    jobApplicationId,
  });
  if (context === 'NOT_FOUND') return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });
  const { cv, job } = context;

  let reservation: { sessionId: Id<'voiceInterviewSessions'>; reservedSeconds: number; plannedSeconds: number };
  try {
    reservation = await auth.convex.mutation(api.voiceInterviews.reserve, {
      bridgeSecret,
      company: data.company,
      companyName: data.company === 'general' ? data.companyName || undefined : undefined,
      role: data.role,
      seniority: data.seniority,
      interviewType: data.interviewType,
      durationMinutes: data.durationMinutes,
      language: data.language,
      jobApplicationId,
      cvSource: cv?.source ?? { kind: 'none' },
      liveFeedback: data.liveFeedback ?? false,
    });
  } catch (error) {
    const code = convexErrorCode(error);
    if (isVoiceErrorCode(code)) return NextResponse.json({ error: code }, { status: VOICE_ERROR_STATUS[code] });
    console.error('[voice-interview] reserve failed', error instanceof Error ? error.message.slice(0, 200) : 'unknown');
    return NextResponse.json({ error: 'SERVER_ERROR' }, { status: 500 });
  }

  const instructions = buildVoiceInterviewerPrompt({
    company: data.company,
    companyName: context.companyName,
    role: data.role,
    seniority: data.seniority,
    interviewType: data.interviewType,
    durationMinutes: Math.max(1, Math.round(reservation.plannedSeconds / 60)),
    language: data.language,
    cvText: cv?.text,
    jobDescription: job?.description,
  });

  const call = await createRealtimeCall({
    sdp: data.sdp,
    session: buildRealtimeSession(instructions, data.language),
    userEmail: auth.email,
  });
  if (!call) {
    await auth.convex
      .mutation(api.voiceInterviews.failReservation, { bridgeSecret, sessionId: reservation.sessionId })
      .catch(() => undefined);
    return NextResponse.json({ error: 'REALTIME_UNAVAILABLE' }, { status: 502 });
  }

  try {
    await auth.convex.mutation(api.voiceInterviews.attachCall, {
      bridgeSecret,
      sessionId: reservation.sessionId,
      callId: call.callId,
    });
  } catch {
    // attachCall hangs the call up itself when the reservation was replaced.
    return NextResponse.json({ error: 'INVALID_STATE' }, { status: 409 });
  }

  return NextResponse.json(
    {
      sessionId: reservation.sessionId,
      sdp: call.sdp,
      reservedSeconds: reservation.reservedSeconds,
      plannedSeconds: reservation.plannedSeconds,
    },
    { status: 201 },
  );
}

export const POST = withRateLimit(withAuth(handler), VOICE_RATE_LIMITS.session);

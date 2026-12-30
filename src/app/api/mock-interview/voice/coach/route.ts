import { NextRequest, NextResponse } from 'next/server';
import { ConvexError } from 'convex/values';
import { z } from 'zod';
import { withAuth, type AuthContext } from '@/lib/api/with-auth';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { buildVoiceCoachInput, buildVoiceCoachInstructions } from '@/lib/ai/prompts/mock-interview/voice-coach';
import { loadVoiceSessionContext } from '@/lib/voice-interview/context';
import { streamCoachTip, voiceAiUnavailable, type CoachUsage } from '@/lib/voice-interview/openai';
import { VOICE_RATE_LIMITS } from '@/lib/voice-interview/rate-limits';
import { api } from '../../../../../../convex/_generated/api';
import type { Id } from '../../../../../../convex/_generated/dataModel';
import { VOICE_MAX_COACH_TIPS } from '../../../../../../convex/lib/voiceInterviewValidators';

export const maxDuration = 30;

const schema = z.object({
  sessionId: z.string().min(1).max(64),
  question: z.string().trim().max(2000).default(''),
  answer: z.string().trim().min(1).max(6000),
  turnIndex: z.number().int().min(0).max(1000),
});

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : 'error';
}

/**
 * One live-feedback tip for the last answer, streamed as plain text. Only for
 * a live call of the caller that was started with live feedback on. The tip
 * is recorded on the call (and later the report) when the stream ends.
 */
async function handler(request: NextRequest, auth: AuthContext): Promise<Response> {
  const bridgeSecret = process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  const unavailable = voiceAiUnavailable();
  if (unavailable) {
    return NextResponse.json({ error: unavailable === 'NO_KEY' ? 'UNAVAILABLE' : unavailable }, { status: 503 });
  }

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'INVALID_REQUEST' }, { status: 400 });
  const data = parsed.data;
  const sessionId = data.sessionId as Id<'voiceInterviewSessions'>;

  const session = await auth.convex.query(api.voiceInterviews.getSession, { sessionId }).catch(() => null);
  if (!session) return NextResponse.json({ error: 'NOT_FOUND' }, { status: 404 });
  if (!session.liveFeedback || session.status !== 'live') return NextResponse.json({ error: 'OFF' }, { status: 403 });
  if (session.coachTipsUsed >= VOICE_MAX_COACH_TIPS) return NextResponse.json({ error: 'LIMIT' }, { status: 429 });

  // Take the slot before the paid call: the ceiling check and the count are one
  // Convex transaction, so parallel requests cannot pass it.
  const reservation = await auth.convex.mutation(api.voiceInterviews.reserveCoachTip, { bridgeSecret, sessionId });
  if (reservation === 'limit') return NextResponse.json({ error: 'LIMIT' }, { status: 429 });
  if (reservation === 'off') return NextResponse.json({ error: 'OFF' }, { status: 403 });

  // A tip in the middle of a call is worth more than a perfect one: it goes
  // ahead without a part of the context that fails to load.
  const context = await loadVoiceSessionContext(auth.convex, session, 'lenient');
  const coachInput = {
    language: session.language,
    companyName: context.companyName,
    role: session.role,
    question: data.question,
    answer: data.answer,
    cvText: context.cv?.text,
    jobDescription: context.job?.description,
    insights: context.insights,
  };

  /** Store the tip and its tokens; if that write fails, still put the tokens in the spend ledger. */
  async function recordTip(text: string, usage: CoachUsage): Promise<void> {
    if (!text.trim() && usage.input + usage.output === 0) return;
    try {
      await auth.convex.mutation(api.voiceInterviews.recordCoachTip, {
        bridgeSecret,
        sessionId,
        turnIndex: data.turnIndex,
        question: data.question,
        text,
        inputTokens: usage.input,
        outputTokens: usage.output,
        reserved: true,
      });
    } catch (error) {
      // Only a ConvexError proves the mutation ran and rolled back. A network
      // or unknown failure may have committed, so writing the ledger again
      // could bill the tokens twice: log it instead.
      if (!(error instanceof ConvexError)) {
        console.error('[voice-coach] tip write outcome unknown; usage not re-recorded', errorName(error));
        return;
      }
      if (usage.input + usage.output === 0) return;
      await auth.convex
        .mutation(api.aiSpend.recordServerUsage, {
          bridgeSecret,
          source: 'voiceCoach',
          inputTokens: usage.input,
          outputTokens: usage.output,
        })
        .catch(() => console.error('[voice-coach] usage not recorded'));
    }
  }

  const stream = await streamCoachTip({
    instructions: buildVoiceCoachInstructions(coachInput),
    input: buildVoiceCoachInput(coachInput),
    onDone: recordTip,
  });
  if (!stream) {
    // Nothing was generated, so the slot goes back.
    await auth.convex.mutation(api.voiceInterviews.releaseCoachTip, { bridgeSecret, sessionId }).catch(() => undefined);
    return NextResponse.json({ error: 'UNAVAILABLE' }, { status: 502 });
  }

  return new Response(stream, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' },
  });
}

export const POST = withRateLimit(withAuth(handler), VOICE_RATE_LIMITS.coach);

import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { optionalUserId } from '@/lib/api/with-auth';
import { checkUserRouteBudget, withRateLimit } from '@/lib/api/with-rate-limit';
import { EMAIL_MAX_LENGTH, FEEDBACK_LIMITS } from '@/lib/constants/validation';
import { getConvexClient } from '@/lib/convex-client';
import { api } from '../../../../convex/_generated/api';

const feedbackSchema = z.object({
  message: z.string().trim().min(10).max(FEEDBACK_LIMITS.message),
  feature: z.enum(['cvRoast', 'salaryRadar', 'brandBoost', 'resumeBuilder', 'general']).optional(),
  pageUrl: z.string().max(FEEDBACK_LIMITS.pageUrl),
  email: z.string().trim().max(EMAIL_MAX_LENGTH).optional(),
  analysisId: z.string().max(FEEDBACK_LIMITS.analysisId).optional(),
});

/**
 * Contextual feedback widget. The only writer of `feedback.submit`
 * (bridge-gated) so the IP rate limit and field bounds always apply. A
 * signed-in caller also spends the per-user bucket it shares with the
 * submit_feedback MCP tool; anonymous feedback counts per IP only.
 */
async function handler(request: NextRequest) {
  const parsed = feedbackSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: 'Invalid feedback' }, { status: 400 });
  }

  const userId = await optionalUserId(request);
  const overBudget = userId ? await checkUserRouteBudget(userId, '/api/feedback') : null;
  if (overBudget) return overBudget;

  try {
    await getConvexClient().mutation(api.feedback.submit, {
      bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET,
      ...parsed.data,
      email: parsed.data.email || undefined,
    });
    return NextResponse.json({ success: true });
  } catch (error) {
    const data = (error as { data?: { code?: string; reason?: string } }).data;
    if (data?.code === 'EMAIL_REJECTED') {
      return NextResponse.json({ success: false, code: data.code, reason: data.reason }, { status: 400 });
    }
    console.error('feedback submit failed:', error);
    return NextResponse.json({ success: false, error: 'Failed to save feedback' }, { status: 500 });
  }
}

export const POST = withRateLimit(handler);

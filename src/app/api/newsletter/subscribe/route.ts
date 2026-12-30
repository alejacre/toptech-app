import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { EMAIL_MAX_LENGTH } from '@/lib/constants/validation';
import { getConvexClient } from '@/lib/convex-client';
import { api } from '../../../../../convex/_generated/api';

const subscribeSchema = z.object({
  email: z.string().trim().min(3).max(EMAIL_MAX_LENGTH),
  locale: z.enum(['es', 'en', 'fr', 'it']).optional(),
});

/**
 * Footer newsletter form. Browsers post here instead of calling
 * `newsletter.subscribe` directly so the IP rate limit applies; the Convex
 * mutation is bridge-gated and rejects anonymous callers. New addresses become
 * `pending` and receive a confirmation email (double opt-in) in `locale`.
 */
async function handler(request: NextRequest) {
  const parsed = subscribeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: 'Invalid email' }, { status: 400 });
  }

  try {
    const result = await getConvexClient().mutation(api.newsletter.subscribe, {
      bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET,
      email: parsed.data.email,
      locale: parsed.data.locale,
      source: 'footer',
    });
    // Same answer for new, pending and active addresses.
    return NextResponse.json({ success: true, pendingConfirmation: result.pendingConfirmation });
  } catch (error) {
    // Email validation failures are the caller's problem; anything else is ours.
    const data = (error as { data?: { code?: string; reason?: string } }).data;
    if (data?.code === 'EMAIL_REJECTED') {
      return NextResponse.json({ success: false, code: data.code, reason: data.reason }, { status: 400 });
    }
    console.error('newsletter subscribe failed:', error);
    return NextResponse.json({ success: false, error: 'Subscription failed' }, { status: 500 });
  }
}

export const POST = withRateLimit(handler);

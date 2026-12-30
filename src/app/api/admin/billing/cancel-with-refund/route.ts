import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { withAuth, type AuthContext } from '@/lib/api/with-auth';
import { getStripeClient } from '@/lib/billing/stripe';
import { cancelSubscriptionWithRefund } from '@/lib/billing/cancel-with-refund';
import { api } from '../../../../../../convex/_generated/api';
import type { Id } from '../../../../../../convex/_generated/dataModel';

const schema = z.object({
  subscriptionId: z.string().min(1).max(64),
  /** Partial refund in cents (TRLGDCU art. 108.4); absent refunds the full payment. */
  amountCents: z.number().int().min(0).max(1_000_000).optional(),
  /** When an email withdrawal arrived (ms since epoch). */
  noticeAt: z.number().int().positive().optional(),
  note: z.string().trim().max(500).optional(),
});

/**
 * Admin "cancel with refund" after a withdrawal, in full or for a partial
 * amount. Admin-only: checked here and again by
 * `requireAdmin` in the Convex query and mutation the helper calls with the
 * caller's own session.
 */
async function handler(request: NextRequest, auth: AuthContext): Promise<Response> {
  const user = await auth.convex.query(api.users.currentUser, {});
  if (!user?.isAdmin) {
    return NextResponse.json({ success: false, error: 'Forbidden' }, { status: 403 });
  }

  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: 'Invalid request' }, { status: 400 });
  }

  const { subscriptionId, amountCents, noticeAt, note } = parsed.data;
  try {
    const result = await cancelSubscriptionWithRefund(
      auth.convex,
      getStripeClient(),
      subscriptionId as Id<'billingSubscriptions'>,
      {
        ...(amountCents !== undefined && { amountCents }),
        ...(noticeAt !== undefined && { noticeAt }),
        ...(note && { note }),
      },
    );
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    console.error('[admin] cancel with refund failed:', error instanceof Error ? error.message : 'unknown error');
    return NextResponse.json({ success: false, error: 'Cancel with refund failed' }, { status: 500 });
  }
}

export const POST = withRateLimit((request: NextRequest) => withAuth(handler)(request));

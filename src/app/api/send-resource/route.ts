import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { api } from '../../../../convex/_generated/api';
import { getConvexClient } from '@/lib/convex-client';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { validateEmail } from '@/lib/email/validation';
import { EMAIL_MAX_LENGTH } from '@/lib/constants/validation';
import { ERRORS } from '@/lib/constants/errors';

const sendResourceSchema = z.object({
  slug: z
    .string()
    .min(1)
    .max(100)
    .regex(/^[a-z0-9-]+$/),
  email: z.string().min(3).max(EMAIL_MAX_LENGTH),
  locale: z.enum(['es', 'en', 'fr', 'it']).optional(),
  /** The unticked-by-default newsletter box. Only an explicit tick subscribes, and then by double opt-in. */
  newsletterOptIn: z.boolean().optional(),
});

/**
 * Email-gated resource download. The storage URL is only released by the
 * bridge-gated `recordDownload` mutation; public queries never expose it.
 * The email gets the file; it joins the newsletter only when the visitor ticks
 * the box, and even then stays `pending` until the address confirms, so nobody can subscribe or reactivate a third party's address.
 */
async function handler(request: NextRequest) {
  try {
    const convex = getConvexClient();
    const parsed = sendResourceSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      const slugIssue = parsed.error.issues.some((issue) => issue.path[0] === 'slug' && issue.code !== 'invalid_type');
      return NextResponse.json(
        { success: false, error: slugIssue ? 'Recurso inválido' : ERRORS.validation.requiredField },
        { status: 400 },
      );
    }
    const { slug, email, locale, newsletterOptIn } = parsed.data;

    const emailCheck = validateEmail(email);
    if (!emailCheck.ok) {
      return NextResponse.json(
        { success: false, error: ERRORS.validation.invalidEmail, code: 'EMAIL_REJECTED', reason: emailCheck.code },
        { status: 400 },
      );
    }

    const resource = await convex.query(api.resourceFiles.getBySlug, { slug });
    if (!resource || resource.hidden) {
      return NextResponse.json({ success: false, error: 'Recurso no encontrado' }, { status: 404 });
    }

    // Record download (returns the URL) + the opted-in confirmation email (independent).
    const [downloadResult, subscribeResult] = await Promise.allSettled([
      convex.mutation(api.resourceFiles.recordDownload, {
        bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET,
        slug,
        email,
      }),
      newsletterOptIn
        ? convex.mutation(api.newsletter.subscribe, {
            bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET,
            email,
            locale,
            source: 'resource',
          })
        : Promise.resolve(null),
    ]);
    if (subscribeResult.status === 'rejected') {
      console.warn('newsletter subscribe failed:', subscribeResult.reason);
    }
    if (downloadResult.status === 'rejected' || !downloadResult.value) {
      if (downloadResult.status === 'rejected') console.error('recordDownload failed:', downloadResult.reason);
      return NextResponse.json({ success: false, error: 'Recurso no encontrado' }, { status: 404 });
    }

    // Only a fresh `pending` subscription queues the confirmation email; an
    // already-active address or a failed subscribe sends nothing.
    const confirmationEmailSent =
      subscribeResult.status === 'fulfilled' && subscribeResult.value?.pendingConfirmation === true;

    return NextResponse.json({ success: true, data: { fileUrl: downloadResult.value, confirmationEmailSent } });
  } catch (error) {
    console.error('Error in send-resource API:', error);
    return NextResponse.json({ success: false, error: 'Error interno del servidor' }, { status: 500 });
  }
}

export const POST = withRateLimit(handler);

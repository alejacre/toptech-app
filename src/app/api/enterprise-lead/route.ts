import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { buildEnterpriseLeadEmail } from '@/emails/enterprise-lead';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { validateEmail } from '@/lib/email/validation';
import { ENTERPRISE_LEAD_LIMITS } from '@/lib/constants/validation';
import { getConvexClient } from '@/lib/convex-client';
import { api } from '../../../../convex/_generated/api';
import { describeDelivery, sendEmail } from '../../../../convex/lib/email/delivery';
import { TEAM_FROM_EMAIL, TEAM_INBOX_EMAIL } from '../../../../convex/lib/email/env';

export const maxDuration = 30;

const enterpriseLeadSchema = z.object({
  companyName: z.string().trim().min(1).max(ENTERPRISE_LEAD_LIMITS.companyName),
  contactName: z.string().trim().min(1).max(ENTERPRISE_LEAD_LIMITS.contactName),
  email: z.string().trim().min(3).max(ENTERPRISE_LEAD_LIMITS.email),
  teamSize: z.string().trim().min(1).max(ENTERPRISE_LEAD_LIMITS.teamSize),
  message: z.string().trim().max(ENTERPRISE_LEAD_LIMITS.message).optional(),
});

/**
 * Enterprise contact form. The only writer of `enterpriseLeads.submit`
 * (bridge-gated) so the IP rate limit and field bounds always apply.
 */
async function handler(request: NextRequest) {
  try {
    const parsed = enterpriseLeadSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: 'Campos obligatorios incompletos' }, { status: 400 });
    }
    const { companyName, contactName, email, teamSize } = parsed.data;
    const message = parsed.data.message || undefined;

    const emailCheck = validateEmail(email);
    if (!emailCheck.ok) {
      return NextResponse.json(
        { success: false, error: 'Email inválido', code: 'EMAIL_REJECTED', reason: emailCheck.code },
        { status: 400 },
      );
    }

    await getConvexClient().mutation(api.enterpriseLeads.submit, {
      bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET,
      companyName,
      contactName,
      email,
      teamSize,
      message,
    });

    // Best effort once the lead is persisted: it is in the admin panel either way.
    const notice = buildEnterpriseLeadEmail({ companyName, contactName, email, teamSize, message });
    const delivery = await sendEmail({
      apiKey: process.env.RESEND_API_KEY,
      message: { from: TEAM_FROM_EMAIL, to: TEAM_INBOX_EMAIL, ...notice },
    });
    if (delivery.status !== 'sent') console.error(describeDelivery('Enterprise lead notification', delivery));

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Enterprise lead error:', error);
    return NextResponse.json({ success: false, error: 'Error al enviar' }, { status: 500 });
  }
}

export const POST = withRateLimit(handler);

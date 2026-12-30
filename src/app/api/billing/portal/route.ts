import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { api } from '../../../../../convex/_generated/api';
import { getStripeClient } from '@/lib/billing/stripe';
import { withAuth, type AuthContext } from '@/lib/api/with-auth';
import { withRateLimit } from '@/lib/api/with-rate-limit';

export const maxDuration = 30;

const schema = z.object({
  locale: z.enum(['es', 'en', 'fr', 'it']).optional(),
});

async function handler(request: NextRequest, auth: AuthContext): Promise<NextResponse> {
  try {
    const payload = schema.parse(await request.json().catch(() => ({})));
    const locale = payload.locale ?? 'es';

    const customer = await auth.convex.query(api.billing.getMyStripeCustomer, {});
    if (!customer?.stripeCustomerId) {
      return NextResponse.json({ success: false, error: 'No existe cliente de Stripe' }, { status: 400 });
    }

    const stripe = getStripeClient();
    const portal = await stripe.billingPortal.sessions.create({
      customer: customer.stripeCustomerId,
      return_url: `${request.nextUrl.origin}/${locale}/profile/plan`,
    });

    return NextResponse.json({ success: true, data: { url: portal.url } });
  } catch (error) {
    console.error('Billing portal error:', error);
    return NextResponse.json({ success: false, error: 'Error al crear el portal de facturación' }, { status: 500 });
  }
}

export const POST = withRateLimit(withAuth(handler));

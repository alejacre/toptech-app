import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { ConvexHttpClient } from 'convex/browser';
import type Stripe from 'stripe';
import { api } from '../../../../../convex/_generated/api';
import { getStripeClient } from '@/lib/billing/stripe';
import { getStripePriceId } from '@/lib/constants/billing';
import { withAuth, type AuthContext } from '@/lib/api/with-auth';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { recordFunnelStepFromServer } from '@/lib/server/funnel-step';
import { IMMEDIATE_START_FIELD_KEY, immediateStartCheckoutParams } from '@/lib/billing/immediate-start';
import { normalizePromoCode, resolvePromotionCode, type ResolvedPromotionCode } from '@/lib/billing/promotion-code';
import { TOOLS_CONTRACT_VERSION } from '../../../../../convex/lib/coachingSessions';

export const maxDuration = 30;

/**
 * Plans on sale for NEW checkouts. Retired codes (pro_monthly_4900, both
 * Elite plans) are deliberately absent: existing holders keep their
 * entitlements, portal and webhooks, but nobody can start a new purchase.
 */
const CHECKOUT_PLAN_CODES = ['pro_3m_150', 'followup_monthly_1999'] as const;
type CheckoutPlanCode = (typeof CHECKOUT_PLAN_CODES)[number];

/** Recurring plans use Stripe subscription mode; the rest are one-off payments. */
function isRecurringPlan(planCode: CheckoutPlanCode): boolean {
  return planCode === 'followup_monthly_1999';
}

const schema = z.object({
  planCode: z.enum(CHECKOUT_PLAN_CODES),
  locale: z.enum(['es', 'en', 'fr', 'it']).optional(),
  /** From a campaign link (`?promo=CYBER99`); checked against Stripe, never trusted. */
  promoCode: z.string().max(100).optional(),
  // No utm_*: campaign labels never reach Stripe (consent rule).
});

async function handler(request: NextRequest, auth: AuthContext): Promise<NextResponse> {
  try {
    const payload = schema.parse(await request.json());
    const locale = payload.locale ?? 'es';

    const user = await auth.convex.query(api.users.currentUser, {});
    if (!user) {
      return NextResponse.json({ success: false, error: 'No autenticado' }, { status: 401 });
    }

    const eligibility = await auth.convex.query(api.billing.getCheckoutEligibility, {
      planCode: payload.planCode,
    });
    if (!eligibility.allowed) {
      return NextResponse.json(
        {
          success: false,
          code: 'PLAN_ALREADY_ACTIVE',
          error: 'Ya tienes activo este plan o uno que lo incluye.',
        },
        { status: 409 },
      );
    }

    // Set up Stripe checkout
    const stripeCustomerId = await ensureStripeCustomer(auth.convex, user);
    const price = await validatePriceConfiguration(payload.planCode);
    // A link's code is applied only where the voucher field would be offered (no prior voucher).
    const promoCode = eligibility.allowPromotionCodes ? normalizePromoCode(payload.promoCode) : undefined;
    const promotion = promoCode ? await lookUpPromotionCode(promoCode, price, stripeCustomerId) : null;

    if (eligibility.allowPromotionCodes) {
      await expireOtherOpenCheckouts(stripeCustomerId, user._id, payload.planCode);
    }

    const sessionUrl = await createCheckoutSession({
      planCode: payload.planCode,
      priceId: price.id,
      stripeCustomerId,
      userId: user._id,
      origin: request.nextUrl.origin,
      locale,
      allowPromotionCodes: eligibility.allowPromotionCodes,
      promotion,
    });

    if (!sessionUrl) {
      return NextResponse.json({ success: false, error: 'No se pudo crear el checkout' }, { status: 500 });
    }

    // Anonymous funnel counter (audit CONV-01): retried, then reported to
    // errorLogs; a failure never fails the checkout.
    await recordFunnelStepFromServer(auth.convex, 'checkout_started', '/api/billing/checkout');

    return NextResponse.json({
      success: true,
      data: { url: sessionUrl },
    });
  } catch (error) {
    console.error('Billing checkout error:', error);

    const message =
      error instanceof z.ZodError ? 'Payload de checkout inválido' : 'Error creando el checkout. Inténtalo de nuevo.';

    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

/** Per-attempt budget for the code lookup, and how many attempts: 2 × 3 s, far inside `maxDuration`. */
const PROMO_LOOKUP_TIMEOUT_MS = 3_000;
const PROMO_LOOKUP_ATTEMPTS = 2;
const RETRYABLE_LOOKUP_ERRORS: ReadonlySet<string> = new Set([
  'PromoLookupTimeout',
  'StripeConnectionError',
  'StripeAPIError',
]);

class PromoLookupTimeout extends Error {
  constructor() {
    super('Promotion code lookup timed out');
    this.name = 'PromoLookupTimeout';
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new PromoLookupTimeout()), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * A failed or stalled lookup (Stripe down, timeout) must not block the
 * purchase: after two short attempts the buyer gets the normal checkout,
 * where the code can still be typed.
 */
async function lookUpPromotionCode(code: string, price: Stripe.Price, stripeCustomerId: string) {
  let lastError: unknown;
  for (let attempt = 1; attempt <= PROMO_LOOKUP_ATTEMPTS; attempt += 1) {
    try {
      return await withTimeout(
        resolvePromotionCode(getStripeClient(), code, { price, stripeCustomerId }),
        PROMO_LOOKUP_TIMEOUT_MS,
      );
    } catch (error) {
      lastError = error;
      // Only a timeout, a network error or a Stripe 5xx can pass on a second try.
      if (!RETRYABLE_LOOKUP_ERRORS.has(errorType(error))) break;
    }
  }
  console.warn('[billing] Promotion code lookup failed; opening the normal checkout:', errorType(lastError));
  return null;
}

/**
 * Stripe refused the pre-applied code itself (an invalid request about
 * `discounts` or the promotion code, by its param, code or message), not
 * something else in the session.
 */
function isPromotionCodeRefusal(error: unknown): boolean {
  if (errorType(error) !== 'StripeInvalidRequestError' || !error || typeof error !== 'object') return false;
  const { param, code, message } = error as { param?: unknown; code?: unknown; message?: unknown };
  const about = [param, code].filter((value): value is string => typeof value === 'string').join(' ');
  // Some refusals name neither field: then the message tells (matched only, never logged).
  return (
    /discounts|promotion_code|coupon/.test(about) ||
    (typeof message === 'string' && /promotion code|coupon|discount/i.test(message))
  );
}

/** The Stripe error type (or the error name), never its message: it can echo request data. */
function errorType(error: unknown): string {
  if (error && typeof error === 'object') {
    const { type, name } = error as { type?: unknown; name?: unknown };
    if (typeof type === 'string') return type;
    if (typeof name === 'string') return name;
  }
  return 'unknown';
}

async function ensureStripeCustomer(
  convex: ConvexHttpClient,
  user: { _id: string; email?: string; name?: string },
): Promise<string> {
  const existingCustomer = await convex.query(api.billing.getMyStripeCustomer, {});
  if (existingCustomer?.stripeCustomerId) {
    return existingCustomer.stripeCustomerId;
  }

  const stripe = getStripeClient();
  const customer = await stripe.customers.create({
    email: user.email ?? undefined,
    name: user.name ?? undefined,
    metadata: {
      appUserId: user._id,
      env: process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? 'development',
    },
  });

  await convex.mutation(api.billing.upsertCustomerForCurrentUser, {
    bridgeSecret: process.env.STRIPE_WEBHOOK_BRIDGE_SECRET,
    stripeCustomerId: customer.id,
  });
  return customer.id;
}

async function validatePriceConfiguration(planCode: CheckoutPlanCode): Promise<Stripe.Price> {
  const priceId = getStripePriceId(planCode);
  const stripe = getStripeClient();
  const price = await stripe.prices.retrieve(priceId);

  const expectedRecurring = isRecurringPlan(planCode);
  const isRecurringPrice = !!price.recurring;

  if (expectedRecurring !== isRecurringPrice) {
    const priceType = expectedRecurring ? 'recurrente' : 'one-time (pago único)';
    const actualType = isRecurringPrice ? 'recurrente' : 'one-time';

    throw new Error(
      `Configuración Stripe inválida para ${planCode}: ` +
        `se esperaba precio ${priceType} y el priceId configurado es ${actualType}. ` +
        `Revisa las variables STRIPE_PRICE_*.`,
    );
  }

  return price;
}

/**
 * Only one voucher-enabled checkout per user stays open. Without this, a user
 * can open Pro and Elite side by side and apply a 100% code to each before
 * either webhook records the first voucher. The same plan's session is left
 * alone so a double click (same idempotency key) still returns a live URL.
 * Convex refuses a second full-discount voucher anyway; this closes the gap
 * before the customer reaches Stripe.
 */
async function expireOtherOpenCheckouts(stripeCustomerId: string, userId: string, planCode: CheckoutPlanCode) {
  const stripe = getStripeClient();
  const open = await stripe.checkout.sessions.list({ customer: stripeCustomerId, status: 'open', limit: 100 });
  // Other plans' sessions, plus this plan's sessions opened before the "start now" request existed.
  const others = open.data.filter(
    (session) =>
      session.metadata?.appUserId === userId &&
      (session.metadata?.planCode !== planCode ||
        !session.custom_fields?.some((field) => field.key === IMMEDIATE_START_FIELD_KEY)),
  );
  await Promise.all(
    others.map((session) =>
      stripe.checkout.sessions.expire(session.id).catch((error: unknown) => {
        // Completed or already expired in the meantime: nothing left to close.
        console.warn(`[billing] Could not expire checkout ${session.id}:`, error);
      }),
    ),
  );
}

async function createCheckoutSession(params: {
  planCode: CheckoutPlanCode;
  priceId: string;
  stripeCustomerId: string;
  userId: string;
  origin: string;
  locale: string;
  allowPromotionCodes: boolean;
  /** A promotion code Stripe accepts for this checkout (resolvePromotionCode), applied up front. */
  promotion: ResolvedPromotionCode | null;
}): Promise<string | null> {
  const { planCode, priceId, stripeCustomerId, userId, origin, locale, allowPromotionCodes, promotion } = params;

  const environment = process.env.VERCEL_ENV ?? process.env.NODE_ENV ?? 'development';
  const metadata = {
    planCode,
    appUserId: userId,
    env: environment,
  };

  const isRecurring = isRecurringPlan(planCode);

  const buildParams = (code: ResolvedPromotionCode | null): Stripe.Checkout.SessionCreateParams => ({
    mode: isRecurring ? 'subscription' : 'payment',
    customer: stripeCustomerId,
    line_items: [{ price: priceId, quantity: 1 }],
    // Stripe takes either a pre-applied code or the code field, never both.
    ...(code ? { discounts: [{ promotion_code: code.id }] } : { allow_promotion_codes: allowPromotionCodes }),
    success_url: `${origin}/${locale}/profile/plan?billing=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/${locale}/profile/plan?billing=cancel`,
    // The language is for the purchase confirmation email, read from the session only; the
    // contract version tells the webhook this purchase is the tools-only one (no session).
    metadata: { ...metadata, locale, contractVersion: TOOLS_CONTRACT_VERSION },
    subscription_data: isRecurring ? { metadata } : undefined,
    // With a code the text above the pay button states the price after it, not the list price.
    ...immediateStartCheckoutParams({
      locale,
      planCode,
      origin,
      promotionApplied: code !== null,
      amountDueCents: code?.amountDueCents,
    }),
  });

  if (!promotion) return openSession(buildParams(null), { environment, userId, planCode });
  try {
    return await openSession(buildParams(promotion), { environment, userId, planCode });
  } catch (error) {
    // The code passed our checks but Stripe refused it here (a rule we do not
    // mirror): open the normal checkout instead of failing the purchase.
    if (!isPromotionCodeRefusal(error)) throw error;
    console.warn(`[billing] Stripe refused promotion code ${promotion.id}; opening the normal checkout`);
    return openSession(buildParams(null), { environment, userId, planCode });
  }
}

async function openSession(
  sessionParams: Stripe.Checkout.SessionCreateParams,
  { environment, userId, planCode }: { environment: string; userId: string; planCode: CheckoutPlanCode },
): Promise<string | null> {
  const stripe = getStripeClient();

  // Retries and double clicks with the same request resolve to the same
  // Stripe session. The key carries a hash of the body because Stripe rejects
  // a reused key with different parameters for 24 h (e.g. after switching
  // language or domain). Once access activates, the eligibility gate above
  // blocks later checkout creation entirely.
  // Stripe replays the cached response for 24 h, so a key reused after that
  // session was paid or expired would hand back a dead checkout page: then
  // open a fresh session under a one-off key.
  const paramsHash = createHash('sha256').update(JSON.stringify(sessionParams)).digest('hex').slice(0, 16);
  const idempotencyKey = `checkout:${environment}:${userId}:${planCode}:${paramsHash}`;
  const session = await stripe.checkout.sessions.create(sessionParams, { idempotencyKey });
  // A replay returns the body as it was when first created (still `open`), so
  // read the session's current status before handing it out.
  const current = session.id ? await stripe.checkout.sessions.retrieve(session.id) : session;
  if (current.status === 'open' || current.status === undefined) return session.url;

  const fresh = await stripe.checkout.sessions.create(sessionParams, {
    idempotencyKey: `${idempotencyKey}:${Date.now()}`,
  });
  return fresh.url;
}

export const POST = withRateLimit(withAuth(handler));

import Stripe from 'stripe';

let stripe: Stripe | null = null;

export function getStripeClient(): Stripe {
  if (stripe) return stripe;

  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    throw new Error('STRIPE_SECRET_KEY is not set');
  }

  stripe = new Stripe(secretKey, {
    // Pinned explicitly so an SDK upgrade never silently changes request or
    // response shapes. Must stay in step with the installed stripe package;
    // webhook payload shapes follow the version set on the Stripe endpoint.
    apiVersion: '2026-08-26.dahlia',
    typescript: true,
  });

  return stripe;
}

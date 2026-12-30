import { api } from '../../../convex/_generated/api';

/** Steps a Next.js route may report; signup and purchases are counted inside Convex. */
export type ServerFunnelStep = 'pricing_viewed' | 'checkout_started';

interface MutationClient {
  mutation(ref: unknown, args: Record<string, unknown>): Promise<unknown>;
}

const ATTEMPTS = 2;

/**
 * Increment the anonymous funnel counter (audit CONV-01) from a route. One
 * retry covers a transient failure (a hot counter row losing an OCC race, a
 * network blip); if it still fails, the miss goes to errorLogs so the daily
 * digest shows an under-counted funnel. Never throws: the funnel must not
 * break the checkout or the beacon it rides on.
 */
export async function recordFunnelStepFromServer(
  client: MutationClient,
  step: ServerFunnelStep,
  route: string,
): Promise<void> {
  const bridgeSecret = process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  let lastError: unknown;
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    try {
      await client.mutation(api.funnelCounts.record, { bridgeSecret, step });
      return;
    } catch (error) {
      lastError = error;
    }
  }
  const message = lastError instanceof Error ? lastError.message : String(lastError);
  console.error(`[funnel] ${step} not recorded after ${ATTEMPTS} attempts:`, lastError);
  try {
    await client.mutation(api.errorLogs.submit, {
      bridgeSecret,
      feature: 'funnel',
      errorType: 'funnel_record_failed',
      phase: step,
      errorMessage: `${step} not recorded after ${ATTEMPTS} attempts: ${message}`.slice(0, 2000),
      browserInfo: {
        userAgent: 'server',
        platform: 'server',
        language: 'unknown',
        viewportWidth: 0,
        viewportHeight: 0,
      },
      pageUrl: route,
    });
  } catch (error) {
    console.error('[funnel] error report failed too:', error);
  }
}

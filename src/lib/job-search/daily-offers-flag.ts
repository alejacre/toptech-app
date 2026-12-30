import { launchFlag } from '@/lib/utils/launch-flag';

/**
 * Frontend launch gate for the daily offers card: once on, the home subscribes
 * to `dailyOffers.listToday`. Who sees offers is still decided server-side by
 * `DAILY_OFFERS_ENABLED` / `DAILY_OFFERS_ALLOWLIST` in Convex.
 */
export function isDailyOffersUiEnabled(): boolean {
  return launchFlag(process.env.NEXT_PUBLIC_DAILY_OFFERS_ENABLED);
}

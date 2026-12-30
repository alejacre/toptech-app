import { planOf } from '../../src/lib/constants/plans';

/**
 * Coaching sessions with Laura that old paid plans included (the catalogue's
 * `includedSessions`). Coaching is no longer sold (24/11/2026): they only
 * serve the refund rule of those purchases (convex/lib/withdrawal.ts). A
 * purchase made after coaching ended has no session rows, so its refund is
 * always in full. Keep it free of `@/` aliases: Convex bundles it.
 */

/**
 * The contract the checkout sells since coaching ended (24/11/2026): the tools
 * only. The checkout stamps it in the session metadata and the webhook keeps
 * it on the purchase (`purchaseConfirmations.contractVersion`). A purchase
 * without it went through the old checkout, whatever its date (including the
 * deploy window), so it keeps the sessions its plan included.
 */
export const TOOLS_CONTRACT_VERSION = 'tools-2026-11';
export type ContractVersion = typeof TOOLS_CONTRACT_VERSION;

/** Sessions a purchase of `planCode` included: none under the tools-only contract. */
export function includedSessionsFor(planCode: string, contractVersion: string | undefined): number {
  if (contractVersion === TOOLS_CONTRACT_VERSION) return 0;
  return planOf(planCode)?.includedSessions?.count ?? 0;
}

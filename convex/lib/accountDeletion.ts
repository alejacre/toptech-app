import { normalizeEmail } from './utils';

/**
 * The account deletion contract the profile dialog, `/api/account/delete`
 * and `accountData.deleteMyAccount` share: the confirmation rule and the error
 * codes. Import-light on purpose, so the browser bundle does not pull the
 * erasure inventory.
 */

export const ACCOUNT_DELETE_ERRORS = {
  confirmationMismatch: 'ACCOUNT_DELETE_CONFIRMATION_MISMATCH',
  organizationOwner: 'ACCOUNT_DELETE_ORGANIZATION_OWNER',
  /** Set by the route when Stripe could not cancel the subscription. */
  billingUnavailable: 'ACCOUNT_DELETE_BILLING_UNAVAILABLE',
  /** Set by the route for any other failure. */
  failed: 'ACCOUNT_DELETE_FAILED',
} as const;

export type AccountDeleteError = (typeof ACCOUNT_DELETE_ERRORS)[keyof typeof ACCOUNT_DELETE_ERRORS];

/** The word that confirms a deletion besides the account email (any case). */
export const DELETE_CONFIRMATION_WORD = 'ELIMINAR';

export function confirmationMatches(confirmation: string, email: string | undefined): boolean {
  const typed = confirmation.trim();
  if (typed.toUpperCase() === DELETE_CONFIRMATION_WORD) return true;
  return !!email && typed.length > 0 && normalizeEmail(typed) === normalizeEmail(email);
}

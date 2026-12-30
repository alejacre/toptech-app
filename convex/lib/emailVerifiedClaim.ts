// No imports: every provider that maps an identity's claims (ID tokens, LinkedIn's OAuth profile) reads it.

/**
 * Whether an identity provider vouches for the address: `email_verified` must
 * be `true`. Apple and LinkedIn have sent boolean claims as the string "true"
 * too, so their providers pass `stringBooleans`; Google never does, and its
 * flows accept only the boolean.
 */
export function emailVerifiedClaim(value: unknown, { stringBooleans = false } = {}): boolean {
  return value === true || (stringBooleans && value === 'true');
}

import { isAppClosed } from '../../src/lib/app-closed/flag';
import { AUTH_ERROR_CODES } from './authErrors';
import { ConvexError } from 'convex/values';
import type { ConvexCredentialsConfig } from '@convex-dev/auth/server';

/**
 * The one error a failed password sign-in throws: unknown email, wrong
 * password, or the lockout after too many attempts. It is a ConvexError, so
 * production keeps it (plain errors are redacted to "Server Error"), and all
 * three causes share it: Convex Auth only locks out existing accounts, so a
 * separate lockout message would tell whether an address has an account. The
 * login form maps it to "Email o contraseña incorrectos…" with the retry and
 * recovery hint (src/lib/auth/error-utils.ts).
 */
export const INVALID_CREDENTIALS = AUTH_ERROR_CODES.invalidCredentials;

/** Convex Auth's sign-in failures: unknown account, wrong password, lockout. */
const CREDENTIAL_FAILURES = new Set(['InvalidAccountId', 'InvalidSecret', 'TooManyFailedAttempts']);

type Authorize = ConvexCredentialsConfig['authorize'];

/**
 * Wraps a Password provider so its `signIn` flow throws INVALID_CREDENTIALS
 * for those failures. While the tools are closed, every failed `signUp` throws
 * SIGNUPS_CLOSED, so the answer does not tell whether an address has an account.
 * Other errors and flows pass through. Convex Auth reads the provider's
 * `options` over its top-level fields, so both get the wrapper.
 */
export function withInvalidCredentialsCode(provider: ConvexCredentialsConfig): ConvexCredentialsConfig {
  const options = (provider as { options?: ConvexCredentialsConfig }).options ?? provider;
  const authorize: Authorize = options.authorize;
  const wrapped: Authorize = async (params, ctx) => {
    try {
      return await authorize(params, ctx);
    } catch (error) {
      if (params.flow === 'signIn' && error instanceof Error && CREDENTIAL_FAILURES.has(error.message)) {
        throw new ConvexError(INVALID_CREDENTIALS);
      }
      if (params.flow === 'signUp' && isAppClosed()) throw new ConvexError(AUTH_ERROR_CODES.signupsClosed);
      throw error;
    }
  };
  return Object.assign({}, provider, { authorize: wrapped, options: { ...options, authorize: wrapped } });
}

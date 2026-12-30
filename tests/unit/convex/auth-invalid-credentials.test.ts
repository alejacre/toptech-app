// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ConvexError } from 'convex/values';
import { passwordProvider } from '../../../convex/auth';
import { INVALID_CREDENTIALS } from '../../../convex/lib/authCredentials';

/**
 * Convex Auth answers a wrong password with "InvalidSecret" and an unknown
 * email with "InvalidAccountId". Production redacts both to "Server Error",
 * so the login form could only say "Error al iniciar sesión". The provider
 * now throws one ConvexError code for both, which survives redaction and
 * does not reveal whether the address has an account.
 */
type Authorize = (params: Record<string, unknown>, ctx: unknown) => Promise<unknown>;
const authorize = (passwordProvider as unknown as { options: { authorize: Authorize } }).options.authorize;

/** An action ctx whose credential lookup (the `auth:store` mutation) answers `result`. */
const ctxAnswering = (result: unknown) => ({ runMutation: async () => result });
const signIn = { flow: 'signIn', email: 'ana@example.com', password: 'a-long-password' };

async function rejection(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error('expected a rejection');
}

describe('password sign-in failures', () => {
  // The lockout shares the code: Convex Auth only locks out existing accounts.
  it.each(['InvalidSecret', 'InvalidAccountId', 'TooManyFailedAttempts'])(
    'turns %s into one INVALID_CREDENTIALS code',
    async (code) => {
      const error = await rejection(authorize(signIn, ctxAnswering(code)));
      expect(error).toBeInstanceOf(ConvexError);
      expect((error as ConvexError<string>).data).toBe(INVALID_CREDENTIALS);
    },
  );

  it('passes other sign-in errors through', async () => {
    const error = await rejection(authorize(signIn, ctxAnswering('AUTH_EMAIL_RATE_LIMITED')));
    expect(error).not.toBeInstanceOf(ConvexError);
    expect((error as Error).message).toBe('AUTH_EMAIL_RATE_LIMITED');
  });

  it('does not touch the other flows', async () => {
    const error = await rejection(
      authorize(
        { ...signIn, flow: 'reset-verification', newPassword: 'a-long-password' },
        ctxAnswering('InvalidAccountId'),
      ),
    );
    expect(error).not.toBeInstanceOf(ConvexError);
    expect((error as Error).message).toBe('InvalidAccountId');
  });
});

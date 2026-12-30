// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { argNames, handlerCalls, publicFunctions } from './_public-functions';

/**
 * A client-provided `userId` is never authorization: a public function that
 * takes one acts on another account, so only an admin or the server bridge may
 * call it. Signed-in users act on themselves through `requireAuthenticatedUser`.
 */

const GUARDS = ['requireAdmin', 'requireBridgeSecret'];
/** Public functions that take a `userId` under another guard. Add one only with the reason. */
const ALLOWED: Record<string, string> = {};

describe('public Convex functions with a userId argument', () => {
  const withUserId = publicFunctions().filter((fn) => argNames(fn).has('userId'));

  it('finds them (the parser still sees the module shape)', () => {
    expect(withUserId.length).toBeGreaterThan(0);
  });

  it('call requireAdmin or requireBridgeSecret in the handler', () => {
    const unguarded = withUserId
      .filter((fn) => !(fn.name in ALLOWED))
      .filter((fn) => {
        const calls = handlerCalls(fn);
        return !GUARDS.some((guard) => calls.has(guard));
      })
      .map((fn) => fn.name);
    expect(unguarded, 'guard these handlers or make them internal').toEqual([]);
  });
});

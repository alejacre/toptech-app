// @vitest-environment node
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConvexError } from 'convex/values';
import { exportPKCS8, generateKeyPair } from 'jose';
import { api } from '../../../convex/_generated/api';
import { makeConvexTest } from '../_convex-test-setup';

/**
 * Email and password through the real `auth:signIn`, with the params the web
 * forms send: sign-up, the emailed code, the reset and the lockout. The last
 * two are what Convex Auth 0.0.95 still let through (GHSA-hmvv-g278-4x95,
 * GHSA-8294-qrgq-r2pw).
 */

const ANA = 'ana@example.com';
const PASSWORD = 'a-long-password';

let sessionSigningKey: string;
let codes: string[];

beforeAll(async () => {
  sessionSigningKey = await exportPKCS8((await generateKeyPair('RS256', { extractable: true })).privateKey);
});

beforeEach(() => {
  codes = [];
  vi.stubEnv('CONVEX_SITE_URL', 'https://password-flow-test.convex.site');
  vi.stubEnv('SITE_URL', 'https://password-flow-test.example');
  vi.stubEnv('JWT_PRIVATE_KEY', sessionSigningKey);
  vi.stubEnv('RESEND_API_KEY', 'test-key');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) !== 'https://api.resend.com/emails') throw new Error(`Unexpected fetch: ${String(input)}`);
      codes.push(/^\d{6}$/m.exec((JSON.parse(String(init?.body)) as { text: string }).text)![0]);
      return Response.json({ id: `email-${codes.length}` });
    }),
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

type TestConvex = ReturnType<typeof makeConvexTest>;

const signIn = (t: TestConvex, provider: string, params: Record<string, unknown>) =>
  t.action(api.auth.signIn, { provider, params });
const password = (t: TestConvex, params: Record<string, unknown>) => signIn(t, 'password', { email: ANA, ...params });
const SIGNED_IN = 'signed in';
/** How an attempt ended: a session, none (a code was emailed), or the reason of the refusal. */
async function outcomeOf(attempt: ReturnType<typeof signIn>): Promise<string> {
  try {
    return (await attempt).tokens ? SIGNED_IN : 'no session';
  } catch (error) {
    return error instanceof ConvexError ? String(error.data) : (error as Error).message;
  }
}
const lastCode = () => codes.at(-1)!;

async function signedUp(t: TestConvex) {
  await password(t, { password: PASSWORD, flow: 'signUp', name: 'Ana' });
  expect(await outcomeOf(password(t, { code: lastCode(), flow: 'email-verification' }))).toBe(SIGNED_IN);
}

describe('email and password while the tools are closed', () => {
  it('answers a taken address like a new one, and existing accounts still sign in and reset', async () => {
    const t = makeConvexTest();
    await signedUp(t);
    vi.stubEnv('NEXT_PUBLIC_APP_CLOSED', 'true');
    const signUp = { password: 'not-anas-password', flow: 'signUp' };
    expect(await outcomeOf(password(t, signUp))).toBe('SIGNUPS_CLOSED');
    expect(await outcomeOf(password(t, { ...signUp, email: 'new@example.com' }))).toBe('SIGNUPS_CLOSED');
    // An alias of a taken inbox is refused by the link rules, not by the closed check.
    expect(await outcomeOf(password(t, { ...signUp, email: 'ana+x@example.com' }))).toBe('SIGNUPS_CLOSED');

    expect(await outcomeOf(password(t, { password: PASSWORD, flow: 'signIn' }))).toBe(SIGNED_IN);
    expect(await outcomeOf(password(t, { flow: 'reset' }))).toBe('no session');
  });
});

describe('asking for a code', () => {
  // Ana's sign-up already spent one verification email of her hour.
  it.each([
    { flow: 'reset', sends: 3 },
    { flow: 'email-verification', sends: 2 },
  ])(
    '$flow answers an unknown address like a known one, up to the limit, and emails nobody',
    async ({ flow, sends }) => {
      const t = makeConvexTest();
      await signedUp(t);
      codes = [];
      const expected = [...Array<string>(sends).fill('no session'), 'AUTH_EMAIL_RATE_LIMITED'];
      for (const outcome of expected) expect(await outcomeOf(password(t, { flow }))).toBe(outcome);
      expect(codes).toHaveLength(sends);

      const unknown = { flow, email: 'nobody@example.com' };
      for (const outcome of ['no session', 'no session', 'no session', 'AUTH_EMAIL_RATE_LIMITED']) {
        expect(await outcomeOf(password(t, unknown))).toBe(outcome);
      }
      expect(codes).toHaveLength(sends);
    },
  );

  it.each([{ redirectTo: 'https://evil.example' }, { redirectTo: 1 }, { phone: 1 }])(
    'does not tell an account apart by a value Convex Auth would refuse: %j',
    async (odd) => {
      const t = makeConvexTest();
      await signedUp(t);
      for (const email of [ANA, 'nobody@example.com']) {
        expect(await outcomeOf(password(t, { flow: 'reset', email, ...odd }))).toBe('no session');
      }
    },
  );

  it('still refuses a code for an address without an account', async () => {
    const t = makeConvexTest();
    const reset = { code: '123456', newPassword: 'another-long-password', flow: 'reset-verification' };
    expect(await outcomeOf(password(t, reset))).not.toBe(SIGNED_IN);
    expect(await outcomeOf(password(t, reset))).not.toBe('no session');
    expect(await outcomeOf(password(t, { code: '123456', flow: 'reset' }))).not.toBe('no session');
  });
});

describe('email and password', () => {
  it('signs up with the emailed code, and signs in afterwards', async () => {
    const t = makeConvexTest();
    expect(await outcomeOf(password(t, { password: PASSWORD, flow: 'signUp', name: 'Ana' }))).toBe('no session');
    expect(await outcomeOf(password(t, { code: lastCode(), flow: 'email-verification' }))).toBe(SIGNED_IN);
    expect(await outcomeOf(password(t, { password: PASSWORD, flow: 'signIn' }))).toBe(SIGNED_IN);
  });

  it('resets the password with the emailed code: the new one works and the old one does not', async () => {
    const t = makeConvexTest();
    await signedUp(t);
    await password(t, { flow: 'reset' });
    const reset = { code: lastCode(), newPassword: 'another-long-password', flow: 'reset-verification' };
    expect(await outcomeOf(password(t, reset))).toBe(SIGNED_IN);
    expect(await outcomeOf(password(t, { password: 'another-long-password', flow: 'signIn' }))).toBe(SIGNED_IN);
    expect(await outcomeOf(password(t, { password: PASSWORD, flow: 'signIn' }))).toBe('INVALID_CREDENTIALS');
  });

  it("refuses another account's code, so guessing one cannot try every pending sign-up at once", async () => {
    const t = makeConvexTest();
    await password(t, { password: PASSWORD, flow: 'signUp', name: 'Ana' });
    const anasCode = lastCode();
    const eva = { email: 'eva@example.com' };
    await password(t, { ...eva, password: PASSWORD, flow: 'signUp', name: 'Eva' });
    const stolen = password(t, { ...eva, code: anasCode, flow: 'email-verification' });
    expect(await outcomeOf(stolen)).toContain('Could not verify code');
    expect(await outcomeOf(password(t, { code: anasCode, flow: 'email-verification' }))).toBe(SIGNED_IN);
  });

  it('counts wrong passwords sent as a sign-up, and then refuses the right one too', async () => {
    const t = makeConvexTest();
    await signedUp(t);
    const guess = (secret: string) => outcomeOf(password(t, { password: secret, flow: 'signUp' }));
    expect(await guess('wrong-password-0')).toContain('already exists');
    for (let i = 1; i < 12; i++) await guess(`wrong-password-${i}`);
    expect(await guess(PASSWORD)).toContain('too many failed attempts');
    expect(await outcomeOf(password(t, { password: PASSWORD, flow: 'signIn' }))).toBe('INVALID_CREDENTIALS');
  });
});

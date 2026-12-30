// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { classifyAuthRequest } from '@/lib/auth/auth-request';
import { AUTH_ERROR_CODES, authErrorCode } from '../../../../convex/lib/authErrors';
import { isInvalidCodeError, parseAuthError } from '@/lib/auth/error-utils';

const post = (body: unknown, path = '/api/auth') =>
  new NextRequest(`https://www.toptech.es${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

const signIn = (args: Record<string, unknown>) => ({ action: 'auth:signIn', args });

describe('classifyAuthRequest', () => {
  it('ignores anything but a POST to /api/auth', async () => {
    expect(await classifyAuthRequest(new NextRequest('https://www.toptech.es/api/auth'))).toBeNull();
    expect(await classifyAuthRequest(post(signIn({}), '/api/other'))).toBeNull();
  });

  it('tells the email flows, the password sign-in and the refresh apart', async () => {
    const password = (params: Record<string, unknown>) => signIn({ provider: 'password', params });
    expect(await classifyAuthRequest(post(password({ flow: 'signUp' })))).toMatchObject({
      sendsEmail: true,
      passwordSignIn: null,
      refreshBody: null,
    });
    expect(await classifyAuthRequest(post(password({ flow: 'reset' })))).toMatchObject({ sendsEmail: true });
    expect(await classifyAuthRequest(post(password({ flow: 'signIn', email: 'a@b.c' })))).toMatchObject({
      sendsEmail: false,
      passwordSignIn: { provider: 'password', params: { flow: 'signIn', email: 'a@b.c' } },
    });
    // Submitting the emailed code is Convex Auth's, not ours.
    expect(await classifyAuthRequest(post(password({ flow: 'signIn', code: '123' })))).toMatchObject({
      passwordSignIn: null,
    });
    const refresh = JSON.stringify(signIn({ refreshToken: 'dummy' }));
    expect(await classifyAuthRequest(post(refresh))).toMatchObject({ passwordSignIn: null, refreshBody: refresh });
  });

  it('reads the body once per request and survives an unparseable one', async () => {
    const request = post('not json');
    const first = classifyAuthRequest(request);
    expect(classifyAuthRequest(request)).toBe(first);
    expect(await first).toEqual({ sendsEmail: false, passwordSignIn: null, refreshBody: null });
  });
});

describe('authErrorCode', () => {
  it('finds our code in a redacted or lower-cased message', () => {
    expect(authErrorCode(new Error('[Request ID: 1] Server Error\nUncaught ConvexError: INVALID_CREDENTIALS'))).toBe(
      AUTH_ERROR_CODES.invalidCredentials,
    );
    expect(authErrorCode('uncaught convexerror: email_already_in_use')).toBe(AUTH_ERROR_CODES.emailAlreadyInUse);
    expect(authErrorCode(new Error('Could not verify code'))).toBeNull();
    expect(authErrorCode(42)).toBeNull();
  });

  it('keeps a coded failure from reading as an invalid code', () => {
    expect(isInvalidCodeError(parseAuthError(new Error('Uncaught ConvexError: INVALID_CREDENTIALS')))).toBe(false);
    expect(isInvalidCodeError(parseAuthError(new Error('Invalid verification code')))).toBe(true);
  });
});

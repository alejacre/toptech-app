// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { validateEmail as validateEmailClient } from '@/lib/email/validation';
import { validateEmail as validateEmailConvex } from '../../../../convex/lib/emailValidation';

/**
 * The form (and the `/api/*` routes) run the client validator; the
 * bridge-gated Convex mutations run the Convex one. For the checks both sides
 * own (format, typo domain, test alias) they must return the same verdict, or
 * the form accepts an address Convex rejects (or shows a different reason).
 * Convex-only checks (disposable, gibberish) live in
 * tests/unit/convex/emailValidation.test.ts.
 */
const CASES: ReadonlyArray<[label: string, input: string, expected: ReturnType<typeof validateEmailClient>]> = [
  ['valid address', 'jane.placeholder@gmail.com', { ok: true }],
  ['padded input', '  jane.placeholder@gmail.com\t', { ok: true }],
  ['mixed-case address', 'Jane.Placeholder@GMAIL.Com', { ok: true }],
  ['plus-tagged address', 'jane.placeholder+jobs@outlook.es', { ok: true }],
  ['non-provider domain', 'me@company.io', { ok: true }],
  ['real word starting with test', 'testaments@example.com', { ok: true }],
  ['real word starting with foo', 'footballfan@example.com', { ok: true }],
  ['real word starting with bar', 'barbara@example.com', { ok: true }],
  ['alias prefix followed by a name', 'tester.john@example.com', { ok: true }],
  ['alias prefix inside a word', 'demonstration@example.com', { ok: true }],
  [
    'typo domain that is also a disposable domain',
    'someone@gmial.com',
    { ok: false, code: 'TYPO_DOMAIN', suggestion: 'someone@gmail.com' },
  ],
  [
    'padded mixed-case typo domain',
    '  Someone@GMIAL.Com ',
    { ok: false, code: 'TYPO_DOMAIN', suggestion: 'someone@gmail.com' },
  ],
  ['typo TLD', 'alguien@hotmail.con', { ok: false, code: 'TYPO_DOMAIN', suggestion: 'alguien@hotmail.com' }],
  ['typo wins over test alias', 'Test@GMAIL.CON', { ok: false, code: 'TYPO_DOMAIN', suggestion: 'test@gmail.com' }],
  ['bare test alias', 'qwerty@example.com', { ok: false, code: 'TEST_ALIAS' }],
  ['digit-suffixed test alias', 'test123@example.com', { ok: false, code: 'TEST_ALIAS' }],
  ['test alias on a provider domain', 'test2@gmail.com', { ok: false, code: 'TEST_ALIAS' }],
  ['padded upper-case test alias', ' ASDF@example.com ', { ok: false, code: 'TEST_ALIAS' }],
  ['test alias on a disposable domain', 'test@mailinator.com', { ok: false, code: 'TEST_ALIAS' }],
  ['no @', 'not-an-email', { ok: false, code: 'INVALID_FORMAT' }],
  ['double @', 'user@@example.com', { ok: false, code: 'INVALID_FORMAT' }],
  ['inner space', 'user @example.com', { ok: false, code: 'INVALID_FORMAT' }],
  ['blank', '   ', { ok: false, code: 'INVALID_FORMAT' }],
];

describe('validateEmail: form vs Convex', () => {
  it.each(CASES)('%s: client and Convex agree', (_label, input, expected) => {
    expect({ client: validateEmailClient(input), convex: validateEmailConvex(input) }).toEqual({
      client: expected,
      convex: expected,
    });
  });

  it('leaves disposable providers to Convex', () => {
    const input = 'jane.placeholder@mailinator.com';
    expect({ client: validateEmailClient(input), convex: validateEmailConvex(input) }).toEqual({
      client: { ok: true },
      convex: { ok: false, code: 'DISPOSABLE_PROVIDER' },
    });
  });
});

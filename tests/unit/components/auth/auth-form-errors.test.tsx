import React from 'react';
import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '../../../utils/render';
import es from '../../../../messages/es.json';
import en from '../../../../messages/en.json';
import fr from '../../../../messages/fr.json';
import it_ from '../../../../messages/it.json';

const mocks = vi.hoisted(() => ({ signIn: vi.fn() }));

// Namespaced keys, so a message read from the wrong namespace (form vs code step) fails.
vi.mock('next-intl', () => ({
  useTranslations: (namespace: string) => (key: string) => `${namespace}.${key}`,
  useLocale: () => 'fr',
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@convex-dev/auth/react', () => ({ useAuthActions: () => ({ signIn: mocks.signIn }) }));
vi.mock('@/hooks/use-posthog-capture', () => ({ usePostHogCapture: () => ({ captureEvent: vi.fn() }) }));

import { AuthForm } from '@/components/auth/auth-form';

type Mode = 'login' | 'signup';
type User = ReturnType<typeof userEvent.setup>;

const PASSWORD = 'a-long-password';
const CODE_LABEL = 'auth.verifyEmail.codeLabel';

async function submitForm(user: User, mode: Mode, { email = 'ana@example.com', password = PASSWORD } = {}) {
  if (mode === 'signup') await user.type(screen.getByLabelText('auth.signup.nameLabel'), 'Ana');
  await user.type(screen.getByLabelText(`auth.${mode}.emailLabel`), email);
  await user.type(screen.getByLabelText(`auth.${mode}.passwordLabel`), password);
  await user.click(screen.getByRole('button', { name: `auth.${mode}.submit` }));
}

/** Signs up with a mixed-case address and lands on the code step. */
async function reachSignupCodeStep(user: User, fields: { password?: string } = {}) {
  mocks.signIn.mockResolvedValueOnce({ signingIn: false });
  render(<AuthForm mode="signup" />);
  await submitForm(user, 'signup', { email: 'Ana@Example.com', ...fields });
  await screen.findByLabelText(CODE_LABEL);
}

async function submitCode(user: User, rejection: string) {
  mocks.signIn.mockRejectedValueOnce(new Error(rejection));
  const input = screen.getByLabelText(CODE_LABEL);
  await user.clear(input);
  await user.type(input, '123456');
  await user.click(screen.getByRole('button', { name: 'auth.verifyEmail.submit' }));
}

const resendButton = () => screen.getByRole('button', { name: /^auth\.verifyEmail\.resend/ });

/** The echo mock shows any key, so check the shown one ships in every locale. */
function expectMessageInEveryLocale(key: string) {
  for (const [locale, messages] of Object.entries({ es, en, fr, it: it_ })) {
    const value = key
      .split('.')
      .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], messages);
    expect(value, `${key} in ${locale}`).toEqual(expect.any(String));
  }
}

/** A wrong login password for ana@example.com, which offers the beta signup link. */
async function openBetaSignupLink(user: User) {
  mocks.signIn.mockRejectedValueOnce(new Error('Invalid password'));
  const login = render(<AuthForm mode="login" />);
  await submitForm(user, 'login');
  return { login, signupLink: await screen.findByRole('link', { name: 'auth.login.betaSignupCta' }) };
}

/** The address a signup visit in this tab starts with. */
function signupPrefill(): string {
  const signup = render(<AuthForm mode="signup" />);
  const value = (screen.getByLabelText('auth.signup.emailLabel') as HTMLInputElement).value;
  signup.unmount();
  return value;
}

describe('AuthForm errors and verification', () => {
  beforeEach(() => {
    mocks.signIn.mockReset();
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    {
      name: 'a throttled send shows the rate limit and never opens the code step',
      mode: 'signup' as const,
      rejection: 'email-verification failed: AUTH_EMAIL_RATE_LIMITED',
      alert: 'errors.api.rateLimit',
    },
    {
      name: 'a server-side disposable rejection shows its reason',
      mode: 'signup' as const,
      rejection: 'ConvexError: {"code":"EMAIL_REJECTED","reason":"DISPOSABLE_PROVIDER"}',
      alert: 'auth.signup.error.emailDisposable',
    },
    {
      // Email rejections live only under auth.signup.error.
      name: 'a server-side disposable rejection on login shows the signup reason',
      mode: 'login' as const,
      rejection: 'ConvexError: {"code":"EMAIL_REJECTED","reason":"DISPOSABLE_PROVIDER"}',
      alert: 'auth.signup.error.emailDisposable',
    },
    {
      // Only Convex runs the gibberish check, and it has no message of its own.
      name: 'a server-side gibberish rejection asks for a real address',
      mode: 'signup' as const,
      rejection: 'ConvexError: {"code":"EMAIL_REJECTED","reason":"GIBBERISH_LOCAL"}',
      alert: 'auth.signup.error.emailTestAlias',
    },
    {
      name: 'an address already in use on login asks for the method that created it',
      mode: 'login' as const,
      rejection: 'Uncaught ConvexError: EMAIL_ALREADY_IN_USE',
      alert: 'auth.login.error.emailAlreadyInUse',
    },
    {
      name: 'a wrong login password offers the beta signup hint',
      mode: 'login' as const,
      rejection: 'Invalid password',
      alert: 'auth.login.error.invalidCredentials',
      betaHint: true,
      recoveryLink: true,
    },
    {
      // Invalid credentials live only under auth.login.error.
      name: 'a signup password rejection shows the login message and no beta hint',
      mode: 'signup' as const,
      rejection: 'Invalid password',
      alert: 'auth.login.error.invalidCredentials',
    },
    {
      // What convex/auth.ts throws for a wrong password and for an unknown email alike.
      name: 'a wrong login password or unknown email says so, without telling which',
      mode: 'login' as const,
      rejection: '[Request ID: 1] Server Error\nUncaught ConvexError: INVALID_CREDENTIALS',
      alert: 'auth.login.error.invalidCredentials',
      betaHint: true,
      recoveryLink: true,
    },
    {
      // A deployment without that mapping still names Convex Auth's own codes.
      name: 'Convex Auth’s wrong-password code shows the credentials message',
      mode: 'login' as const,
      rejection: '[Request ID: 1] Server Error\nUncaught Error: InvalidSecret\n    at retrieveAccount',
      alert: 'auth.login.error.invalidCredentials',
      betaHint: true,
      recoveryLink: true,
    },
    {
      name: 'Convex Auth’s unknown-account code shows the same message',
      mode: 'login' as const,
      rejection: '[Request ID: 1] Server Error\nUncaught Error: InvalidAccountId\n    at retrieveAccount',
      alert: 'auth.login.error.invalidCredentials',
      betaHint: true,
      recoveryLink: true,
    },
    {
      name: 'any other login failure keeps the generic message',
      mode: 'login' as const,
      rejection: '[Request ID: 1] Server Error',
      alert: 'auth.login.error.generic',
    },
    {
      name: 'too many failed attempts reads like wrong credentials, so it reveals no account',
      mode: 'login' as const,
      rejection: '[Request ID: 1] Server Error\nUncaught Error: TooManyFailedAttempts',
      alert: 'auth.login.error.invalidCredentials',
      betaHint: true,
      recoveryLink: true,
    },
  ])('$name', async ({ mode, rejection, alert, betaHint = false, recoveryLink = false }) => {
    mocks.signIn.mockRejectedValueOnce(new Error(rejection));
    const user = userEvent.setup();
    render(<AuthForm mode={mode} />);
    await submitForm(user, mode);

    expect(await screen.findByRole('alert')).toHaveTextContent(alert);
    expect(screen.queryByLabelText(CODE_LABEL)).toBeNull();
    expectMessageInEveryLocale(alert);

    expect(screen.queryByText('auth.login.betaHint') !== null, 'beta hint shown').toBe(betaHint);
    expect(screen.queryByRole('link', { name: 'auth.login.betaSignupCta' }) !== null, 'beta signup link shown').toBe(
      betaHint,
    );
    const recovery = within(screen.getByRole('alert')).queryAllByRole('link', {
      name: 'auth.login.error.recoverPassword',
    });
    expect(recovery, 'recovery link in the alert').toHaveLength(Number(recoveryLink));
  });

  it('links wrong login credentials to password recovery', async () => {
    mocks.signIn.mockRejectedValueOnce(new Error('Uncaught ConvexError: INVALID_CREDENTIALS'));
    render(<AuthForm mode="login" />);
    await submitForm(userEvent.setup(), 'login');

    const alert = await screen.findByRole('alert');
    expect(within(alert).getByRole('link', { name: 'auth.login.error.recoverPassword' })).toHaveAttribute(
      'href',
      '/auth/reset-password',
    );
    expectMessageInEveryLocale('auth.login.error.recoverPassword');
  });

  it('an unverified login opens the code step', async () => {
    mocks.signIn.mockRejectedValueOnce(new Error('Could not verify email'));
    const user = userEvent.setup();
    render(<AuthForm mode="login" />);
    await submitForm(user, 'login');

    expect(await screen.findByLabelText(CODE_LABEL)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText('auth.login.betaHint')).toBeNull();
  });

  // Analytics record page URLs and link hrefs,
  // so the address never rides in the link.
  it('hands the typed address to signup once, never through the URL', async () => {
    const user = userEvent.setup();
    const { login, signupLink } = await openBetaSignupLink(user);
    expect(signupLink).toHaveAttribute('href', '/auth/signup');
    await user.click(signupLink);
    login.unmount();

    expect(signupPrefill()).toBe('ana@example.com');
    // An abandoned handoff does not prefill a later visit.
    expect(signupPrefill()).toBe('');
  });

  // These open signup in another tab or window, so this tab's form never reads the address.
  it.each([{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }])(
    'leaves nothing behind in this tab on a %o click',
    async (modifier) => {
      const { login, signupLink } = await openBetaSignupLink(userEvent.setup());
      fireEvent.click(signupLink, modifier);
      login.unmount();

      expect(signupPrefill()).toBe('');
    },
  );

  // The auth shell can redirect before the signup form mounts and clears the handoff.
  it.each([
    { name: 'half a minute', delayMs: 30_000, prefill: 'ana@example.com' },
    { name: 'ten minutes', delayMs: 10 * 60_000, prefill: '' },
  ])('starts a signup visit $name after the click with "$prefill"', async ({ delayMs, prefill }) => {
    const { login, signupLink } = await openBetaSignupLink(userEvent.setup());
    vi.useFakeTimers({ toFake: ['Date'] });
    fireEvent.click(signupLink);
    login.unmount();

    vi.setSystemTime(Date.now() + delayMs);
    expect(signupPrefill()).toBe(prefill);
  });

  it.each([
    { name: 'a 7-character password', email: 'ana@example.com', password: 'short12', alert: 'error.weakPassword' },
    { name: 'a test alias', email: 'test@example.com', password: PASSWORD, alert: 'error.emailTestAlias' },
  ])('blocks $name on signup before calling the server', async ({ email, password, alert }) => {
    const user = userEvent.setup();
    render(<AuthForm mode="signup" />);
    await submitForm(user, 'signup', { email, password });

    expect(await screen.findByRole('alert')).toHaveTextContent(`auth.signup.${alert}`);
    expect(mocks.signIn).not.toHaveBeenCalled();
  });

  it('replaces a typo domain with the suggestion and signs up with it', async () => {
    mocks.signIn.mockResolvedValue({ signingIn: false });
    const user = userEvent.setup();
    render(<AuthForm mode="signup" />);
    await submitForm(user, 'signup', { email: 'placeholder@gmail.con' });
    expect(mocks.signIn).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'auth.signup.error.useSuggestion' }));
    expect(screen.getByLabelText('auth.signup.emailLabel')).toHaveValue('placeholder@gmail.com');
    expect(screen.queryByRole('alert')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'auth.signup.submit' }));
    await screen.findByLabelText(CODE_LABEL);
    expect(mocks.signIn).toHaveBeenCalledWith('password', expect.objectContaining({ email: 'placeholder@gmail.com' }));
  });

  it('verifies the code for the lowercased address and keeps each failure on its step', async () => {
    const user = userEvent.setup();
    await reachSignupCodeStep(user);

    await submitCode(user, 'Invalid code');
    expect(await screen.findByRole('alert')).toHaveTextContent('auth.verifyEmail.error.invalidCode');
    expect(mocks.signIn).toHaveBeenLastCalledWith('password', {
      email: 'ana@example.com',
      code: '123456',
      flow: 'email-verification',
    });

    await submitCode(user, 'Uncaught ConvexError: EMAIL_ALREADY_IN_USE');
    expect(await screen.findByLabelText('auth.signup.emailLabel')).toBeInTheDocument();
    expect(screen.queryByLabelText(CODE_LABEL)).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent('auth.signup.error.emailAlreadyInUse');
  });

  it('resends the code in the UI locale and treats an existing account as sent', async () => {
    const user = userEvent.setup();
    await reachSignupCodeStep(user);

    mocks.signIn.mockRejectedValueOnce(new Error('Account placeholder already exists'));
    await user.click(resendButton());

    expect(await screen.findByText('auth.verifyEmail.resent')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    // `?locale=fr` is what convex/auth.ts authEmailLocaleFromUrl reads to localize the email.
    expect(mocks.signIn).toHaveBeenLastCalledWith('password', {
      email: 'ana@example.com',
      password: PASSWORD,
      flow: 'signUp',
      name: 'Ana',
      redirectTo: '?locale=fr',
    });
  });

  it('resends with the password as sign-up stored it, without the spaces around it', async () => {
    const user = userEvent.setup();
    await reachSignupCodeStep(user, { password: ` ${PASSWORD} ` });
    await user.click(resendButton());

    await screen.findByText('auth.verifyEmail.resent');
    const sent = mocks.signIn.mock.calls.map(([, params]) => (params as { password: string }).password);
    expect(sent).toEqual([PASSWORD, PASSWORD]);
  });

  // The verify-code message ("could not check the code") described the wrong step.
  it('says the new code could not be sent when the resend fails', async () => {
    const user = userEvent.setup();
    await reachSignupCodeStep(user);

    mocks.signIn.mockRejectedValueOnce(new Error('Network down'));
    await user.click(resendButton());

    expect(await screen.findByRole('alert')).toHaveTextContent('auth.verifyEmail.error.resendFailed');
    expect(screen.queryByText('auth.verifyEmail.resent')).toBeNull();
  });

  it('shows a throttled resend and locks the button for 30 seconds', async () => {
    const user = userEvent.setup();
    await reachSignupCodeStep(user);

    vi.useFakeTimers();
    mocks.signIn.mockRejectedValueOnce(new Error('AUTH_EMAIL_RATE_LIMITED'));
    fireEvent.click(resendButton());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByRole('alert')).toHaveTextContent('errors.api.rateLimit');
    expect(resendButton()).toBeDisabled();
    act(() => {
      vi.advanceTimersByTime(29_000);
    });
    expect(resendButton()).toBeDisabled();
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(resendButton()).toBeEnabled();
    expect(resendButton()).toHaveTextContent('auth.verifyEmail.resend');
  });
});

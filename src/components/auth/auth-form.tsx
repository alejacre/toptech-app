'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useSearchParams } from 'next/navigation';
import { useAuthActions } from '@convex-dev/auth/react';
import { m } from 'framer-motion';
import { fadeInDown, fadeInUp } from '@/lib/constants/animations';
import { Eye, EyeOff, ArrowLeft, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import { rememberMarketingOptIn } from '@/lib/newsletter/marketing-opt-in';
import { getPathname, Link } from '@/i18n/navigation';
import {
  parseAuthError,
  isVerificationError,
  isAccountExistsError,
  isInvalidCredentialsError,
  isInvalidCodeError,
  isEmailAlreadyInUseError,
  isAuthEmailRateLimitedError,
  parseEmailRejectedReason,
} from '@/lib/auth/error-utils';
import { validateEmail } from '@/lib/email/validation';
import type { EmailRejectionCode } from '@/lib/constants/validation';
import { GoogleIcon } from '@/components/shared/google-icon';
import { LinkedInIcon } from '@/components/shared/linkedin-icon';
import { usePostHogCapture } from '@/hooks/use-posthog-capture';
import { getAuthNavigationHref, getSafeInternalRedirect } from '@/lib/auth/redirect';
import { isCheckoutResumeRedirect } from '@/lib/billing/checkout-campaign';
import { isLinkedInAuthEnabled } from '@/lib/auth/linkedin-flag';
import { readsSessionInBrowser } from '@/lib/auth/session-routes';
import { oauthReturnPath } from '@/lib/acquisition';
import { isAppClosed } from '@/lib/app-closed/flag';
import { clearSignupEmail, handOffSignupEmail, readSignupEmail } from '@/lib/auth/signup-email-handoff';
import { markSignupPending } from '@/lib/auth/signup-pending';
import { ErrorMessage } from './error-message';
import { OAuthDivider } from './oauth-divider';

type AuthMode = 'login' | 'signup';
type Step = 'form' | 'verify';

interface AuthFormProps {
  mode: AuthMode;
  externalError?: string | null;
  onExternalErrorDismiss?: () => void;
}

const COOLDOWN_SECONDS = 30;
const MIN_PASSWORD_LENGTH = 8;

/** The `auth.signup.error` message of each email rejection (a typo with a suggestion shows it instead). */
const EMAIL_REJECTION_MESSAGE_KEYS = {
  INVALID_FORMAT: 'emailInvalidFormat',
  TYPO_DOMAIN: 'emailInvalidFormat',
  TEST_ALIAS: 'emailTestAlias',
  DISPOSABLE_PROVIDER: 'emailDisposable',
  // Convex only, with no message of its own: like a test alias, keyboard mash is no real inbox.
  GIBBERISH_LOCAL: 'emailTestAlias',
} as const satisfies Record<EmailRejectionCode, string>;

export function AuthForm({ mode, externalError, onExternalErrorDismiss }: AuthFormProps) {
  const { signIn } = useAuthActions();
  const searchParams = useSearchParams();
  const locale = useLocale();
  const t = useTranslations(`auth.${mode}`);
  const tv = useTranslations('auth.verifyEmail');
  const tLogin = useTranslations('auth.login');
  const tClosed = useTranslations('landing.closed');
  const tSignupError = useTranslations('auth.signup.error');
  const tOAuth = useTranslations('auth.oauth');
  const tAria = useTranslations('common.aria');
  const tApiErrors = useTranslations('errors.api');
  const { captureEvent } = usePostHogCapture();

  const redirect = getSafeInternalRedirect(searchParams.get('redirect'), '');
  // A buyer on the way to the Pro checkout: the header says this is the step before paying.
  const checkoutNext = isCheckoutResumeRedirect(redirect);
  const fromAdmin = searchParams.get('from') === 'admin';
  // OAuth returns to this path (Convex Auth prefixes SITE_URL). An explicit redirect already carries
  // its locale. Otherwise come back to this auth page in the same locale: its shell then routes the
  // signed-in user by onboarding state, exactly as after a password sign-in (and as One Tap does).
  // `startOAuth` adds the return marker and the in-memory campaign (`oauthReturnPath`).
  // A static page reads the session from browser storage, which only a page that read the
  // session cookie fills after an OAuth sign-in: those destinations return through this
  // auth page, which stores the session and goes on to the redirect.
  const authPagePath = getPathname({ href: fromAdmin ? '/admin/login' : `/auth/${mode}`, locale });
  const oauthRedirectTo = !redirect
    ? authPagePath
    : !fromAdmin && readsSessionInBrowser(redirect)
      ? getAuthNavigationHref(authPagePath, { redirect })
      : redirect;

  function getAuthHref(path: string): string {
    return getAuthNavigationHref(path, { redirect, fromAdmin });
  }

  const [step, setStep] = useState<Step>('form');
  const [name, setName] = useState('');
  const [email, setEmail] = useState(() => (mode === 'signup' ? readSignupEmail() : ''));
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [credentialsFailed, setCredentialsFailed] = useState(false);
  const [typoSuggestion, setTypoSuggestion] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isResending, setIsResending] = useState(false);
  const [marketingOptIn, setMarketingOptIn] = useState(false);
  const [resent, setResent] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const cooldownRef = useRef<ReturnType<typeof setInterval> | null>(null);

  function startOAuth(provider: 'google' | 'linkedin') {
    if (mode === 'signup' && typeof window !== 'undefined') {
      markSignupPending(provider);
      rememberMarketingOptIn(marketingOptIn);
    }
    captureEvent(mode === 'signup' ? 'signup_started' : 'login_started', { method: provider });
    // Read at click time: the full-page round trip loses the in-memory campaign otherwise.
    void signIn(provider, { redirectTo: oauthReturnPath(oauthRedirectTo) });
  }

  const startCooldown = useCallback(() => {
    setCooldown(COOLDOWN_SECONDS);

    cooldownRef.current = setInterval(() => {
      setCooldown((prev) => {
        if (prev <= 1) {
          if (cooldownRef.current) {
            clearInterval(cooldownRef.current);
            cooldownRef.current = null;
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  }, []);

  useEffect(() => {
    return () => {
      if (cooldownRef.current) clearInterval(cooldownRef.current);
    };
  }, []);

  // The beta hint's address prefills this form once (see signup-email-handoff).
  useEffect(() => {
    if (mode === 'signup') clearSignupEmail();
  }, [mode]);

  function resetVerificationState(): void {
    setStep('form');
    setError(null);
    setCode('');
    setResent(false);
  }

  function getResendButtonText(): string {
    if (isResending) return tv('resending');
    if (cooldown > 0) return tv('resendIn', { seconds: cooldown });
    return tv('resend');
  }

  async function handleEmailSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();

    const trimmedEmail = email.trim();
    const trimmedName = name.trim();
    const trimmedPassword = password.trim();
    const isSignup = mode === 'signup';

    // Validate required fields
    if (!trimmedEmail || !trimmedPassword) return;
    if (isSignup && !trimmedName) return;

    // Validate password strength for signup
    if (isSignup && trimmedPassword.length < MIN_PASSWORD_LENGTH) {
      setError(t('error.weakPassword'));
      return;
    }

    setError(null);
    setCredentialsFailed(false);
    setTypoSuggestion(null);

    // Client-side quality gate on signup only (server enforces too)
    if (isSignup) {
      const result = validateEmail(trimmedEmail);
      if (!result.ok) {
        setEmailRejectionError(result.code, result.suggestion);
        return;
      }
    }

    setIsSubmitting(true);

    try {
      const authParams = {
        email: trimmedEmail.toLowerCase(),
        password: trimmedPassword,
        flow: isSignup ? 'signUp' : 'signIn',
        ...(isSignup && { name: trimmedName }),
        // Carried into the verification email so its copy matches the UI locale.
        redirectTo: `?locale=${locale}`,
      };

      await signIn('password', authParams);

      // Signup triggers OTP email without throwing error
      if (isSignup) {
        markSignupPending('password');
        rememberMarketingOptIn(marketingOptIn);
        captureEvent('signup_started', { method: 'password' });
        setStep('verify');
        setIsSubmitting(false);
      } else {
        captureEvent('login_completed', { method: 'password' });
      }
    } catch (err) {
      const message = parseAuthError(err);
      handleAuthError(message);
      setIsSubmitting(false);
    }
  }

  function setEmailRejectionError(code: EmailRejectionCode, suggestion?: string): void {
    if (code === 'TYPO_DOMAIN' && suggestion) {
      setTypoSuggestion(suggestion);
      setError(tSignupError('emailTypoDomain', { suggestion }));
      return;
    }
    setError(tSignupError(EMAIL_REJECTION_MESSAGE_KEYS[code]));
  }

  function applyTypoSuggestion(): void {
    if (!typoSuggestion) return;
    setEmail(typoSuggestion);
    setTypoSuggestion(null);
    setError(null);
  }

  function handleAuthError(message: string): void {
    // Before the verification check: a throttled send must not open the code step.
    if (isAuthEmailRateLimitedError(message)) {
      setError(tApiErrors('rateLimit'));
      return;
    }

    // Check for verification required
    if (isVerificationError(message)) {
      setStep('verify');
      return;
    }

    const rejection = parseEmailRejectedReason(message);
    if (rejection) {
      setEmailRejectionError(rejection);
      return;
    }

    // Check for specific error types
    if (isEmailAlreadyInUseError(message)) {
      setError(t('error.emailAlreadyInUse'));
      return;
    }

    if (isAccountExistsError(message)) {
      setError(tSignupError('emailInUse'));
      return;
    }

    if (isInvalidCredentialsError(message)) {
      setError(tLogin('error.invalidCredentials'));
      if (mode === 'login') {
        setCredentialsFailed(true);
      }
      return;
    }

    // Default to generic error
    setError(t('error.generic'));
  }

  async function handleVerifyCode(e: React.FormEvent): Promise<void> {
    e.preventDefault();

    const trimmedCode = code.trim();
    if (!trimmedCode) return;

    setIsSubmitting(true);
    setError(null);

    try {
      await signIn('password', {
        email: email.toLowerCase().trim(),
        code: trimmedCode,
        flow: 'email-verification',
      });
      // Success - Convex Auth will set the session automatically.
      // signup_completed is emitted from PostHogIdentity once useCurrentUser
      // resolves, using the signup_method tag set on signup_started.
    } catch (err) {
      const message = parseAuthError(err);
      if (isEmailAlreadyInUseError(message)) {
        setStep('form');
        setError(t('error.emailAlreadyInUse'));
      } else if (isInvalidCodeError(message)) {
        setError(tv('error.invalidCode'));
      } else {
        setError(tv('error.generic'));
      }
      setIsSubmitting(false);
    }
  }

  async function handleResendCode(): Promise<void> {
    setIsResending(true);
    setError(null);
    setResent(false);

    try {
      const trimmedName = name.trim();
      const resendParams = {
        email: email.toLowerCase().trim(),
        // As sign-up stored it: another one counts as a wrong password, up to the lockout.
        password: password.trim(),
        flow: 'signUp' as const,
        ...(trimmedName && { name: trimmedName }),
        redirectTo: `?locale=${locale}`,
      };

      await signIn('password', resendParams);
      setResent(true);
    } catch (err) {
      const message = parseAuthError(err);
      // Account exists error is expected for resend: the code was sent.
      if (isAccountExistsError(message)) {
        setResent(true);
      } else if (isAuthEmailRateLimitedError(message)) {
        setError(tApiErrors('rateLimit'));
      } else {
        setError(tv('error.resendFailed'));
      }
    } finally {
      setIsResending(false);
      startCooldown();
    }
  }

  // Verification step UI
  if (step === 'verify') {
    return (
      <m.div {...fadeInUp} className="w-full max-w-sm mx-auto">
        <div className="bg-card border border-border rounded-lg p-6 sm:p-8">
          {/* Header */}
          <div className="text-center mb-6">
            <h1 className="font-display text-2xl font-extrabold text-foreground mb-1">{tv('title')}</h1>
            <p className="text-muted-foreground text-sm">{tv('subtitle', { email: email.toLowerCase().trim() })}</p>
          </div>

          {/* Error */}
          <ErrorMessage error={error} />

          {/* Resent confirmation */}
          {resent && (
            <m.div
              {...fadeInDown}
              className="mb-4 p-3 rounded-lg bg-success/10 border border-success/30 text-success text-sm text-center"
            >
              {tv('resent')}
            </m.div>
          )}

          {/* OTP Form */}
          <form onSubmit={handleVerifyCode} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="verify-code" className="block text-sm font-normal text-foreground">
                {tv('codeLabel')}
              </label>
              <Input
                id="verify-code"
                type="text"
                inputMode="numeric"
                maxLength={6}
                pattern="[0-9]*"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                placeholder={tv('codePlaceholder')}
                className="text-center text-lg tracking-widest"
                autoComplete="one-time-code"
                autoFocus
                required
              />
            </div>

            <Button type="submit" disabled={isSubmitting || !code.trim()} size="lg" className="w-full min-h-11">
              {isSubmitting ? tv('submitting') : tv('submit')}
            </Button>
          </form>

          {/* Resend */}
          <div className="mt-4 text-center">
            <Button
              type="button"
              variant="link"
              className="min-h-11"
              onClick={handleResendCode}
              disabled={isResending || cooldown > 0}
            >
              {getResendButtonText()}
            </Button>
          </div>

          {/* Back to form */}
          <div className="mt-4 text-center">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={resetVerificationState}
              className="min-h-11 text-muted-foreground hover:text-accent-link"
            >
              <ArrowLeft className="size-3" />
              {tv('backToLogin')}
            </Button>
          </div>
        </div>
      </m.div>
    );
  }

  return (
    <m.div {...fadeInUp} className="w-full max-w-sm mx-auto">
      <div className="bg-card border border-border rounded-lg p-6 sm:p-8">
        {/* Header */}
        <div className="text-center mb-6">
          <h1 className="font-display text-2xl font-extrabold text-foreground mb-1">
            {checkoutNext ? t('checkoutTitle') : t('title')}
          </h1>
          {!isAppClosed() && (checkoutNext || mode === 'signup') && (
            <p className="text-muted-foreground text-sm">{checkoutNext ? t('checkoutSubtitle') : t('subtitle')}</p>
          )}
        </div>

        {/* External error (e.g. admin-only block) */}
        {externalError && (
          <div className="mb-4 p-3 rounded-lg bg-destructive/10 border border-destructive/30 text-destructive text-sm flex items-start justify-between gap-2">
            <span>{externalError}</span>
            {onExternalErrorDismiss && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={onExternalErrorDismiss}
                aria-label={tAria('closeError')}
                className="shrink-0 opacity-60 hover:opacity-100"
              >
                <X aria-hidden="true" className="size-4" />
              </Button>
            )}
          </div>
        )}

        {/* Error with its next step: recover the password, or take the suggested email address. */}
        <ErrorMessage
          error={error}
          action={
            credentialsFailed ? (
              <Link
                href={getAuthHref('/auth/reset-password')}
                className="font-bold text-destructive underline underline-offset-2"
              >
                {tLogin('error.recoverPassword')}
              </Link>
            ) : typoSuggestion ? (
              <button
                type="button"
                onClick={applyTypoSuggestion}
                className="-my-3 py-3 font-bold text-destructive underline underline-offset-2"
              >
                {tSignupError('useSuggestion')}
              </button>
            ) : undefined
          }
        />

        {/* Beta hint */}
        {credentialsFailed && !isAppClosed() && (
          <div className="mb-4 p-3 rounded-lg bg-muted border border-border text-sm">
            <p className="text-muted-foreground mb-2">{tLogin('betaHint')}</p>
            <Button asChild variant="ghost" size="sm" className="h-auto p-0 text-accent-link hover:text-accent-link/80">
              <Link href={getAuthHref('/auth/signup')} onClick={(event) => handOffSignupEmail(email.trim(), event)}>
                {tLogin('betaSignupCta')}
              </Link>
            </Button>
          </div>
        )}

        {/* Unticked by default; applies to OAuth and email signup alike. */}
        {mode === 'signup' && (
          <div className="mb-4 flex items-start gap-2">
            <Checkbox
              id="auth-marketing-optin"
              checked={marketingOptIn}
              onCheckedChange={setMarketingOptIn}
              className="mt-0.5"
            />
            <label htmlFor="auth-marketing-optin" className="text-xs text-muted-foreground">
              {t('marketingOptIn')}
            </label>
          </div>
        )}

        {/* OAuth Section */}
        <div className="space-y-3">
          <Button type="button" variant="outline" className="w-full min-h-11" onClick={() => startOAuth('google')}>
            <GoogleIcon className="mr-2 size-4" />
            {tOAuth('google')}
          </Button>
          {isLinkedInAuthEnabled() && (
            <Button type="button" variant="outline" className="w-full min-h-11" onClick={() => startOAuth('linkedin')}>
              <LinkedInIcon className="mr-2 size-4" />
              {tOAuth('linkedin')}
            </Button>
          )}
        </div>

        <OAuthDivider text={tOAuth('divider')} />

        {/* Email/Password Form */}
        <form onSubmit={handleEmailSubmit} className="space-y-4">
          {mode === 'signup' && (
            <div className="space-y-1.5">
              <label htmlFor="auth-name" className="block text-sm font-normal text-foreground">
                {t('nameLabel')}
              </label>
              <Input
                id="auth-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="name"
                required
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label htmlFor="auth-email" className="block text-sm font-normal text-foreground">
              {t('emailLabel')}
            </label>
            <Input
              id="auth-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder={t('emailPlaceholder')}
              autoComplete="email"
              autoFocus
              required
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="auth-password" className="block text-sm font-normal text-foreground">
                {t('passwordLabel')}
              </label>
              {mode === 'login' && (
                <Link
                  href={getAuthHref('/auth/reset-password')}
                  className="inline-flex min-h-11 items-center text-xs text-accent-link underline underline-offset-2 md:min-h-6"
                >
                  {t('forgotPassword')}
                </Link>
              )}
            </div>
            <div className="relative">
              <Input
                id="auth-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="pr-12"
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                minLength={mode === 'signup' ? MIN_PASSWORD_LENGTH : undefined}
                aria-describedby={mode === 'signup' ? 'auth-password-hint' : undefined}
                aria-invalid={error ? true : undefined}
                required
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-lg"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-1 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                aria-label={showPassword ? tAria('hidePassword') : tAria('showPassword')}
                aria-pressed={showPassword}
              >
                {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
              </Button>
            </div>
            {mode === 'signup' && (
              <p id="auth-password-hint" className="text-xs text-muted-foreground">
                {t('passwordHint', { min: MIN_PASSWORD_LENGTH })}
              </p>
            )}
          </div>

          <Button
            type="submit"
            disabled={isSubmitting || !email.trim() || !password.trim() || (mode === 'signup' && !name.trim())}
            size="lg"
            className="w-full min-h-11"
          >
            {isSubmitting ? t('submitting') : t('submit')}
          </Button>
        </form>

        {/* Toggle login/signup */}
        <p className="text-center mt-6 text-sm text-muted-foreground">
          {isAppClosed() ? (
            tClosed('noNewAccounts')
          ) : (
            <>
              {mode === 'login' ? t('noAccount') : t('hasAccount')}{' '}
              <Link
                href={getAuthHref(`/auth/${mode === 'login' ? 'signup' : 'login'}`)}
                className="inline-block -my-3 py-3 text-accent-link font-normal hover:underline"
              >
                {mode === 'login' ? t('signupLink') : t('loginLink')}
              </Link>
            </>
          )}
        </p>
      </div>
    </m.div>
  );
}

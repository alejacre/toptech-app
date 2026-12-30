'use client';

import { useState } from 'react';
import { useAuthActions } from '@convex-dev/auth/react';
import { useSearchParams } from 'next/navigation';
import { m } from 'framer-motion';
import { fadeInUp } from '@/lib/constants/animations';
import { CheckCircle, ArrowLeft, Eye, EyeOff } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Link } from '@/i18n/navigation';
import { parseAuthError, isAuthEmailRateLimitedError, isInvalidCodeError } from '@/lib/auth/error-utils';
import { getAuthNavigationHref } from '@/lib/auth/redirect';
import { ErrorMessage } from '@/components/auth/error-message';
import { IconCircle } from '@/components/shared/icon-circle';

type Step = 'email' | 'code' | 'done';

export default function ResetPasswordPage() {
  const { signIn } = useAuthActions();
  const searchParams = useSearchParams();
  const locale = useLocale();
  const t = useTranslations('auth.resetPassword');
  const tApiErrors = useTranslations('errors.api');
  const tAria = useTranslations('common.aria');
  const loginHref = getAuthNavigationHref('/auth/login', {
    redirect: searchParams.get('redirect'),
    fromAdmin: searchParams.get('from') === 'admin',
  });

  const [step, setStep] = useState<Step>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSendCode(e: React.FormEvent): Promise<void> {
    e.preventDefault();

    const trimmedEmail = email.trim();
    if (!trimmedEmail) return;

    setIsSubmitting(true);
    setError(null);

    try {
      await signIn('password', {
        email: trimmedEmail.toLowerCase(),
        flow: 'reset',
        // Carried into the reset email so its copy matches the UI locale.
        redirectTo: `?locale=${locale}`,
      });
      setStep('code');
    } catch (err) {
      setError(isAuthEmailRateLimitedError(parseAuthError(err)) ? tApiErrors('rateLimit') : t('error.generic'));
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleResetPassword(e: React.FormEvent): Promise<void> {
    e.preventDefault();

    const trimmedCode = code.trim();
    const trimmedPassword = newPassword.trim();

    if (!trimmedCode || !trimmedPassword) return;

    if (trimmedPassword.length < 8) {
      setError(t('error.passwordTooShort'));
      return;
    }

    setIsSubmitting(true);
    setError(null);

    try {
      await signIn('password', {
        email: email.toLowerCase().trim(),
        code: trimmedCode,
        newPassword: trimmedPassword,
        flow: 'reset-verification',
      });
      setStep('done');
    } catch (err) {
      const message = parseAuthError(err);
      if (isInvalidCodeError(message)) {
        setError(t('error.invalidCode'));
      } else {
        setError(t('error.resetFailed'));
      }
    } finally {
      setIsSubmitting(false);
    }
  }

  function handleChangeEmail(): void {
    setStep('email');
    setCode('');
    setError(null);
  }

  function getStepTitle(): string {
    if (step === 'done') return t('resetSuccess');
    if (step === 'code') return t('newPasswordTitle');
    return t('title');
  }

  function getStepSubtitle(): string | null {
    if (step === 'done') return null;
    if (step === 'code') return t('newPasswordSubtitle', { email: email.trim() });
    return t('subtitle');
  }

  return (
    <div className="min-h-screen bg-background flex items-center justify-center px-4 py-12">
      <m.div {...fadeInUp} className="w-full max-w-sm">
        <div className="bg-card border border-border rounded-lg p-6 sm:p-8">
          {step === 'done' && <IconCircle icon={CheckCircle} tone="success" className="mx-auto mb-6" />}

          {/* Header */}
          <h1 className="font-display text-2xl font-extrabold text-foreground text-center mb-2">{getStepTitle()}</h1>
          {getStepSubtitle() && (
            <p className="text-muted-foreground text-center text-sm mb-6 break-words">{getStepSubtitle()}</p>
          )}

          {/* Error */}
          <ErrorMessage error={error} />

          {/* Step 1: Enter email */}
          {step === 'email' && (
            <form onSubmit={handleSendCode} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="reset-email" className="block text-sm font-normal text-foreground">
                  {t('emailLabel')}
                </label>
                <Input
                  id="reset-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t('emailPlaceholder')}
                  autoComplete="email"
                  autoFocus
                />
              </div>

              <Button type="submit" disabled={isSubmitting || !email.trim()} size="lg" className="w-full min-h-11">
                {isSubmitting ? t('submitting') : t('submit')}
              </Button>
            </form>
          )}

          {/* Step 2: Enter code + new password */}
          {step === 'code' && (
            <form onSubmit={handleResetPassword} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="reset-code" className="block text-sm font-normal text-foreground">
                  {t('codeLabel')}
                </label>
                <Input
                  id="reset-code"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  pattern="[0-9]*"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                  placeholder={t('codePlaceholder')}
                  className="text-center text-lg tracking-widest"
                  autoComplete="one-time-code"
                  autoFocus
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="reset-new-password" className="block text-sm font-normal text-foreground">
                  {t('newPasswordLabel')}
                </label>
                <div className="relative">
                  <Input
                    id="reset-new-password"
                    type={showPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    aria-describedby="reset-password-hint"
                    className="pr-12"
                    autoComplete="new-password"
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
                <p id="reset-password-hint" className="text-xs text-muted-foreground">
                  {t('newPasswordHint')}
                </p>
              </div>

              <Button
                type="submit"
                disabled={isSubmitting || !code.trim() || !newPassword.trim()}
                size="lg"
                className="w-full min-h-11"
              >
                {isSubmitting ? t('resetSubmitting') : t('resetSubmit')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={isSubmitting}
                onClick={handleChangeEmail}
                className="w-full min-h-11"
              >
                {t('changeEmail')}
              </Button>
            </form>
          )}

          {/* Step 3: Done */}
          {step === 'done' && (
            <div className="mt-2">
              <Button asChild size="lg" className="w-full min-h-11">
                <Link href={loginHref}>{t('goToLogin')}</Link>
              </Button>
            </div>
          )}

          {/* Back to login */}
          {step !== 'done' && (
            <div className="mt-6 text-center">
              <Link
                href={loginHref}
                className="min-h-11 text-sm text-accent-link underline underline-offset-2 inline-flex items-center gap-1"
              >
                <ArrowLeft className="size-3" />
                {t('backToLogin')}
              </Link>
            </div>
          )}
        </div>
      </m.div>
    </div>
  );
}

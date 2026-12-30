'use client';

import { useState } from 'react';
import { Link } from '@/i18n/navigation';
import { m, AnimatePresence } from 'framer-motion';
import { Check } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ThemeToggleDesktop, ThemeToggleMobile } from '@/components/theme/theme-toggle';
import { SocialLinks } from '@/components/general/social-links';
import { LocaleSwitcher } from '@/components/shared/locale-switcher';
import { BrandMark } from '@/components/shared/brand-mark';
import { isAppClosed } from '@/lib/app-closed/flag';
import { cn } from '@/lib/utils';
import { ANIMATION } from '@/lib/constants/design-tokens';

/** Footer links, Recursos included (it is in the guest navbar too). */
export const FOOTER_LINKS = [
  { key: 'about', href: '/#proof' },
  { key: 'resources', href: '/resources' },
  { key: 'contact', href: '/contact' },
  { key: 'privacy', href: '/privacy' },
  { key: 'cookies', href: '/cookies' },
  { key: 'terms', href: '/terms' },
] as const;

/** Links into the landing's sections and the tools; gone while the tools are closed. */
const TOOL_LINK_KEYS: readonly string[] = ['about', 'resources'];

interface FooterProps {
  hideNewsletter?: boolean;
}

function Logo({ size }: { size: 'sm' | 'md' }): React.ReactNode {
  const isSmall = size === 'sm';

  return (
    <Link href="/" className={cn('flex min-h-6 items-center', isSmall ? 'gap-1.5' : 'gap-2')}>
      <BrandMark className={isSmall ? 'size-5' : 'size-7'} sizes="28px" />
      <span className={cn('font-display font-bold', isSmall ? 'text-sm' : 'text-base')}>TŌPTĒCH</span>
    </Link>
  );
}

export default function Footer({ hideNewsletter = false }: FooterProps): React.ReactNode {
  // Closed: nobody can subscribe, whatever the page asks for.
  const showNewsletter = !hideNewsletter && !isAppClosed();
  const t = useTranslations('footer');
  const locale = useLocale();
  const tAria = useTranslations('common.aria');
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [message, setMessage] = useState('');

  const links = FOOTER_LINKS.filter(({ key }) => !isAppClosed() || !TOOL_LINK_KEYS.includes(key)).map(
    ({ key, href }) => ({ label: t(`links.${key}`), href }),
  );

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setStatus('loading');

    try {
      const res = await fetch('/api/newsletter/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, locale }),
      });
      const result = (await res.json()) as { success: boolean; pendingConfirmation?: boolean };
      if (!res.ok || !result.success) throw new Error('subscribe_failed');
      setStatus('success');
      setMessage(result.pendingConfirmation ? t('newsletter.successPending') : t('newsletter.successNew'));
      setEmail('');
    } catch {
      setStatus('error');
      setMessage(t('newsletter.error'));
    }
  }

  return (
    <footer className="py-12 md:py-16">
      <div className="container mx-auto px-4">
        {showNewsletter && (
          <div className="max-w-md mx-auto text-center mb-10 md:mb-12">
            <h2 className="font-display text-xl md:text-2xl font-bold mb-2">{t('newsletter.title')}</h2>
            <p className="text-sm text-muted-foreground mb-5">{t('newsletter.description')}</p>

            <AnimatePresence mode="wait">
              {status === 'success' ? (
                <m.div
                  key="success"
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ type: 'spring', stiffness: 300, damping: 25 }}
                  className="flex items-center justify-center gap-2 text-success font-normal py-3"
                >
                  <m.div
                    initial={{ scale: 0 }}
                    animate={{ scale: 1 }}
                    transition={{ type: 'spring', stiffness: 400, damping: 15, delay: ANIMATION.entrance.stagger }}
                  >
                    <Check className="size-4" />
                  </m.div>
                  {message}
                </m.div>
              ) : (
                <m.form
                  key="form"
                  initial={{ opacity: 0, y: ANIMATION.entrance.y / 2 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -ANIMATION.entrance.y / 2 }}
                  transition={{ duration: ANIMATION.duration.normal }}
                  onSubmit={handleSubmit}
                  className="flex flex-col sm:flex-row gap-3"
                >
                  <Input
                    aria-label={tAria('email')}
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t('newsletter.placeholder')}
                    required
                    variant="ghost"
                    className="flex-1 min-h-11"
                    disabled={status === 'loading'}
                  />
                  <Button type="submit" variant="outline" className="min-h-11" disabled={status === 'loading'}>
                    {status === 'loading' ? t('newsletter.submitting') : t('newsletter.submit')}
                  </Button>
                </m.form>
              )}
            </AnimatePresence>

            <AnimatePresence>
              {status === 'error' && (
                <m.p
                  initial={{ opacity: 0, y: -ANIMATION.entrance.y / 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -ANIMATION.entrance.y / 4 }}
                  transition={{ duration: ANIMATION.duration.fast }}
                  className="text-destructive text-sm mt-2"
                >
                  {message}
                </m.p>
              )}
            </AnimatePresence>

            <p className="text-xs text-muted-foreground mt-3">
              {t('newsletter.disclaimer')}{' '}
              <Link href="/privacy" className="text-accent-link underline underline-offset-2">
                {t('newsletter.privacyLink')}
              </Link>
            </p>
          </div>
        )}

        {showNewsletter && <div className="border-t border-border mb-8" />}

        {/* Mobile */}
        <div className="md:hidden flex flex-col items-center gap-3 text-center">
          <Logo size="sm" />
          <div className="flex items-center gap-2">
            <ThemeToggleMobile />
            <LocaleSwitcher />
          </div>
          <div className="flex flex-wrap justify-center gap-x-4 gap-y-1">
            {links.map((l) => (
              <Link
                key={l.label}
                href={l.href}
                className="inline-flex min-h-11 items-center px-1 text-xs text-muted-foreground hover:text-foreground transition-colors"
              >
                {l.label}
              </Link>
            ))}
          </div>
          <SocialLinks />
          <p className="text-xs text-muted-foreground">{new Date().getFullYear()} TŌPTĒCH</p>
        </div>

        {/* Desktop */}
        <div className="hidden md:flex flex-col items-center gap-4">
          <Logo size="md" />
          <div className="flex items-center gap-3">
            <ThemeToggleDesktop />
            <LocaleSwitcher />
          </div>
          <div className="flex flex-wrap justify-center gap-4">
            {links.map((l) => (
              <Link
                key={l.label}
                href={l.href}
                className="inline-flex min-h-6 items-center text-xs text-muted-foreground hover:text-foreground transition-colors"
              >
                {l.label}
              </Link>
            ))}
          </div>
          <SocialLinks />
          <p className="text-xs text-muted-foreground">
            {new Date().getFullYear()} {t('copyright')}
          </p>
        </div>
      </div>
    </footer>
  );
}

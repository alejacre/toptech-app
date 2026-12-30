'use client';

import * as Dialog from '@radix-ui/react-dialog';
import { m, AnimatePresence } from 'framer-motion';
import { ArrowRight, LogOut, User, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { isAppClosed } from '@/lib/app-closed/flag';
import { Button } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';
import { LocaleSwitcherInline } from '@/components/shared/locale-switcher';
import { menuContainerVariants, menuItemVariants } from '@/lib/constants/animations';

interface MobileLink {
  href: string;
  label: string;
}

interface MobileMenuProps {
  /** Referenced by the toggle's `aria-controls`. */
  id: string;
  /** Login link, carrying the current page as redirect. */
  loginHref?: string;
  /** Label of the signup CTA, the same one the desktop navbar shows. */
  ctaLabel: string;
  isOpen: boolean;
  onClose: () => void;
  links: MobileLink[];
  isAuthenticated?: boolean;
  /** The session is pending or being confirmed: neither the guest links and CTA nor the account. */
  isSessionLoading?: boolean;
  userName?: string;
  onLogout?: () => void;
}

export default function MobileMenu({
  id,
  loginHref = '/auth/login',
  ctaLabel,
  isOpen,
  onClose,
  links,
  isAuthenticated,
  isSessionLoading = false,
  userName,
  onLogout,
}: MobileMenuProps): React.ReactElement | null {
  const t = useTranslations('nav');
  const tAria = useTranslations('common.aria');

  return (
    <AnimatePresence>
      {isOpen && (
        <Dialog.Root open modal onOpenChange={(open) => !open && onClose()}>
          <Dialog.Portal forceMount>
            <Dialog.Content
              id={id}
              aria-label={tAria('menu')}
              aria-modal="true"
              onCloseAutoFocus={(e) => e.preventDefault()}
              asChild
            >
              <m.div
                className="fixed inset-0 z-[60] bg-background flex flex-col items-center justify-center overflow-y-auto overscroll-contain py-16"
                variants={menuContainerVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
              >
                <Dialog.Title className="sr-only">{tAria('menu')}</Dialog.Title>
                <Dialog.Close
                  aria-label={tAria('closeMenu')}
                  className="absolute right-4 top-4 flex size-11 items-center justify-center rounded-lg text-foreground transition-colors hover:text-accent-link focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="size-6" />
                </Dialog.Close>
                <nav className="flex flex-col items-center gap-1">
                  {(isSessionLoading ? [] : links).map((link) => (
                    <m.div key={link.href} variants={menuItemVariants}>
                      <Link
                        href={link.href}
                        onClick={onClose}
                        className="inline-flex min-h-11 items-center px-2 text-xl font-normal transition-colors text-foreground hover:text-accent-link"
                      >
                        {link.label}
                      </Link>
                    </m.div>
                  ))}

                  {isSessionLoading ? (
                    <div aria-hidden="true" data-testid="mobile-menu-placeholder" className="mt-4 h-28 w-56" />
                  ) : isAuthenticated ? (
                    <m.div variants={menuItemVariants} className="mt-4 flex flex-col items-center gap-3">
                      <span className="text-sm text-muted-foreground flex items-center gap-1.5">
                        <User className="size-4" />
                        {userName}
                      </span>
                      <Button asChild variant="outline" size="xl" className="gap-2">
                        <Link href="/profile" onClick={onClose}>
                          <User className="size-5" />
                          {t('profile')}
                        </Link>
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => {
                          onLogout?.();
                          onClose();
                        }}
                        className="gap-2"
                      >
                        <LogOut className="size-4" />
                        {t('logout')}
                      </Button>
                    </m.div>
                  ) : (
                    <m.div variants={menuItemVariants} className="mt-4 flex flex-col items-center gap-2">
                      {!isAppClosed() && (
                        <Button asChild size="xl" className="gap-2">
                          <Link href="/auth/signup" onClick={onClose}>
                            {ctaLabel}
                            <ArrowRight className="size-5" />
                          </Link>
                        </Button>
                      )}
                      <Button asChild variant="ghost" size="xl">
                        <Link href={loginHref} onClick={onClose}>
                          {t('login')}
                        </Link>
                      </Button>
                    </m.div>
                  )}

                  <m.div variants={menuItemVariants} className="mt-4">
                    <LocaleSwitcherInline onSwitch={onClose} />
                  </m.div>
                </nav>
              </m.div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </AnimatePresence>
  );
}

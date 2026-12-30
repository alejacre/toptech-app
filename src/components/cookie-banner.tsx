'use client';

import { useState, useEffect, useRef } from 'react';
import { m, AnimatePresence } from 'framer-motion';
import { fadeInOut } from '@/lib/constants/animations';
import { Settings, X } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import {
  DEFAULT_CONSENT,
  getCookieConsent,
  saveCookieConsent,
  subscribeOpenCookieSettings,
  useHasCookieDecision,
  type CookieChoice,
  type CookieConsent,
} from '@/lib/consent';
import { useOverlayTurn } from '@/lib/first-visit-overlays';

interface CookieToggleProps {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}

function CookieToggle({ id, label, description, checked, onChange, disabled }: CookieToggleProps) {
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div className="flex-1">
        <label htmlFor={id} className="text-sm font-normal text-foreground cursor-pointer">
          {label}
        </label>
        <p className="text-xs text-muted-foreground mt-0.5">{description}</p>
      </div>
      <button
        type="button"
        id={id}
        role="switch"
        aria-label={label}
        aria-checked={checked}
        disabled={disabled}
        onClick={() => !disabled && onChange(!checked)}
        className={cn(
          'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50',
          checked ? 'bg-accent' : 'bg-muted',
          disabled && 'opacity-50 cursor-not-allowed',
        )}
      >
        <span
          className={cn(
            'pointer-events-none inline-block size-5 transform rounded-full bg-foreground shadow-sm ring-0 transition-transform',
            checked ? 'translate-x-5' : 'translate-x-0',
          )}
        />
      </button>
    </div>
  );
}

export default function CookieBanner(): React.ReactNode {
  const tCookie = useTranslations('cookieBanner');
  const hasStoredConsent = useHasCookieDecision();
  // Settings can be reopened after consent was given; otherwise the banner
  // shows until a choice is stored.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const myTurn = useOverlayTurn('cookieBanner');
  const show = (settingsOpen || !hasStoredConsent) && myTurn;
  const [expanded, setExpanded] = useState(false);
  const [consent, setConsent] = useState<CookieConsent>(DEFAULT_CONSENT);
  const bannerRef = useRef<HTMLDivElement>(null);

  // Publish how much of the screen bottom the banner covers (`--cookie-banner-h`), so bars
  // fixed to the bottom, like the offer's pay bar, can sit above it instead of under it.
  useEffect(() => {
    const banner = bannerRef.current;
    if (!show || !banner || typeof ResizeObserver === 'undefined') return;
    const root = document.documentElement;
    // offsetTop ignores the entrance animation's transform, so this is the resting position.
    const publish = () =>
      root.style.setProperty('--cookie-banner-h', `${Math.max(0, window.innerHeight - banner.offsetTop)}px`);
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(banner);
    window.addEventListener('resize', publish);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', publish);
      root.style.removeProperty('--cookie-banner-h');
    };
  }, [show]);

  useEffect(
    () =>
      subscribeOpenCookieSettings(() => {
        // The toggles start from the stored choice, so saving without a change keeps it.
        setConsent(getCookieConsent() ?? DEFAULT_CONSENT);
        setSettingsOpen(true);
        setExpanded(true);
      }),
    [],
  );

  function saveAndClose(choice: CookieChoice): void {
    saveCookieConsent(choice);
    setSettingsOpen(false);
    setExpanded(false);
  }

  function handleAcceptAll(): void {
    saveAndClose({ essential: true, analytics: true, preferences: true });
  }

  function handleRejectAll(): void {
    saveAndClose({ essential: true, analytics: false, preferences: false });
  }

  function handleSavePreferences(): void {
    saveAndClose(consent);
  }

  if (!show) return null;

  return (
    <AnimatePresence>
      <m.div
        ref={bannerRef}
        initial={{ y: 100, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 100, opacity: 0 }}
        transition={{ type: 'spring', damping: 25, stiffness: 300 }}
        className="fixed bottom-[calc(0.5rem+env(safe-area-inset-bottom))] left-[max(0.5rem,env(safe-area-inset-left))] right-[max(0.5rem,env(safe-area-inset-right))] md:bottom-[calc(1rem+env(safe-area-inset-bottom))] md:left-auto md:right-4 md:max-w-md z-[60]"
      >
        <div className="bg-card border border-border rounded-lg shadow-lg overflow-hidden">
          {/* Compact view */}
          <AnimatePresence mode="wait">
            {!expanded ? (
              <m.div key="compact" {...fadeInOut} transition={{ duration: 0.15 }} className="p-3 md:p-4">
                {/* Mobile: short message and an icon-only configure button, so the card stays low. */}
                <p className="mb-2 text-xs md:mb-3 md:text-sm text-muted-foreground">
                  <span className="md:hidden">{tCookie('messageShort')}</span>
                  <span className="hidden md:inline">{tCookie('message')}</span>{' '}
                  <Link
                    href="/cookies"
                    className="inline-block -my-3 py-3 text-accent-link underline underline-offset-2"
                  >
                    {tCookie('moreInfo')}
                  </Link>
                </p>
                <div className="flex gap-2">
                  <Button variant="outline" onClick={handleRejectAll} className="flex-1 md:min-w-[6rem] min-h-11">
                    {tCookie('reject')}
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => setExpanded(true)}
                    aria-label={tCookie('configure')}
                    className="min-h-11 md:flex-1 md:min-w-[6rem]"
                  >
                    <Settings className="size-3.5" />
                    <span className="hidden md:inline">{tCookie('configure')}</span>
                  </Button>
                  {/* Accept and reject carry the same weight, so neither choice is nudged. */}
                  <Button variant="outline" onClick={handleAcceptAll} className="flex-1 md:min-w-[6rem] min-h-11">
                    {tCookie('accept')}
                  </Button>
                </div>
              </m.div>
            ) : (
              <m.div key="expanded" {...fadeInOut} transition={{ duration: 0.15 }} className="p-4">
                {/* Header */}
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-display font-bold text-sm">{tCookie('configTitle')}</h3>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setExpanded(false)}
                    aria-label={tCookie('closeConfig')}
                  >
                    <X className="size-4 text-muted-foreground" />
                  </Button>
                </div>

                {/* Cookie options */}
                <div className="divide-y divide-border">
                  <CookieToggle
                    id="cookie-essential"
                    label={tCookie('categories.essential.label')}
                    description={tCookie('categories.essential.description')}
                    checked={true}
                    onChange={() => {}}
                    disabled
                  />
                  <CookieToggle
                    id="cookie-analytics"
                    label={tCookie('categories.analytics.label')}
                    description={tCookie('categories.analytics.description')}
                    checked={consent.analytics}
                    onChange={(checked) => setConsent((c) => ({ ...c, analytics: checked }))}
                  />
                  <CookieToggle
                    id="cookie-preferences"
                    label={tCookie('categories.preferences.label')}
                    description={tCookie('categories.preferences.description')}
                    checked={consent.preferences}
                    onChange={(checked) => setConsent((c) => ({ ...c, preferences: checked }))}
                  />
                </div>

                {/* Actions */}
                <div className="flex gap-2 mt-4">
                  <Button variant="outline" onClick={handleRejectAll} className="flex-1 min-h-11">
                    {tCookie('essentialOnly')}
                  </Button>
                  <Button variant="outline" onClick={handleSavePreferences} className="flex-1 min-h-11">
                    {tCookie('savePreferences')}
                  </Button>
                </div>

                {/* Link to full policy */}
                <p className="text-xs text-muted-foreground text-center mt-3">
                  <Link href="/cookies" className="text-accent-link underline underline-offset-2">
                    {tCookie('viewFullPolicy')}
                  </Link>
                </p>
              </m.div>
            )}
          </AnimatePresence>
        </div>
      </m.div>
    </AnimatePresence>
  );
}

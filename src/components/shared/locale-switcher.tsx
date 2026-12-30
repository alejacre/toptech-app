'use client';

import { useLocale, useTranslations } from 'next-intl';
import { Globe } from 'lucide-react';
import { usePathname, useRouter } from '@/i18n/navigation';
import { routing, type Locale } from '@/i18n/routing';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

function useLocaleSwitch(): { locale: string; switchTo: (locale: Locale) => void } {
  const locale = useLocale();
  const { replace } = useRouter();
  const pathname = usePathname();
  return { locale, switchTo: (next) => replace(pathname, { locale: next }) };
}

/** Compact globe dropdown. Touch-sized (44px) below `md`, dense on desktop. */
export function LocaleSwitcher(): React.ReactNode {
  const { locale, switchTo } = useLocaleSwitch();
  const t = useTranslations('nav.language');

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className="gap-1.5 border border-border/50 bg-secondary/50 text-foreground hover:bg-secondary"
          aria-label={`${t('label')}: ${t(locale as Locale)}`}
        >
          <Globe className="size-4" />
          <span className="font-normal">{t(locale as Locale)}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {routing.locales.map((l) => (
          <DropdownMenuItem
            key={l}
            onClick={() => switchTo(l)}
            className={cn('min-h-11 md:min-h-0 cursor-pointer', locale === l && 'bg-accent/10 text-accent-link')}
          >
            {t(l)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Inline row of locale buttons for full-screen menus, where a nested dropdown would be clumsy. */
export function LocaleSwitcherInline({ onSwitch }: { onSwitch?: () => void }): React.ReactNode {
  const { locale, switchTo } = useLocaleSwitch();
  const t = useTranslations('nav.language');

  return (
    <div role="group" aria-label={t('label')} className="flex items-center gap-1">
      <Globe className="size-4 text-muted-foreground mr-1" aria-hidden="true" />
      {routing.locales.map((l) => (
        <button
          key={l}
          type="button"
          lang={l}
          aria-current={locale === l ? 'true' : undefined}
          onClick={() => {
            switchTo(l);
            onSwitch?.();
          }}
          className={cn(
            'inline-flex h-11 items-center justify-center rounded-lg px-3 text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            locale === l ? 'bg-accent/10 text-accent-link' : 'text-foreground hover:bg-secondary',
          )}
        >
          {t(l)}
        </button>
      ))}
    </div>
  );
}

'use client';

import { useState } from 'react';
import { useTheme } from 'next-themes';
import { useTranslations } from 'next-intl';
import { useMounted } from '@/hooks/use-mounted';
import { Sun, Moon, Monitor, Check } from 'lucide-react';
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { DropdownMenuRadioGroup, DropdownMenuRadioItem } from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const themes = [
  { value: 'light', icon: Sun },
  { value: 'dark', icon: Moon },
  { value: 'system', icon: Monitor },
] as const;

function ThemeIcon({ theme }: { theme: string | undefined }): React.ReactNode {
  const iconClass = 'size-4';

  if (theme === 'dark') return <Moon className={iconClass} />;
  if (theme === 'system') return <Monitor className={iconClass} />;
  return <Sun className={iconClass} />;
}

// Desktop: Segmented control with sliding indicator
export function ThemeToggleDesktop(): React.ReactNode {
  const { theme, setTheme } = useTheme();
  const mounted = useMounted();
  const t = useTranslations('common.theme');

  if (!mounted) {
    return <div className="h-9 w-[108px] rounded-lg bg-secondary/50 animate-pulse" />;
  }

  const activeIndex = themes.findIndex((t) => t.value === theme);

  return (
    <div className="relative flex items-center gap-0.5 p-1 rounded-lg bg-secondary/50 border border-border/50 backdrop-blur-sm">
      {/* Slides by its own width plus the gap, so it tracks the buttons at both sizes. */}
      <div
        aria-hidden
        className="absolute left-1 size-8 rounded-lg bg-background shadow-sm border border-border/50 transition-transform duration-200 motion-reduce:transition-none max-md:size-11"
        style={{ transform: `translateX(calc(${Math.max(activeIndex, 0)} * (100% + 0.125rem)))` }}
      />
      {themes.map(({ value, icon: Icon }) => (
        <Button
          key={value}
          variant="ghost"
          size="icon-sm"
          onClick={() => setTheme(value)}
          className={cn(
            'relative z-10',
            theme === value ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
          )}
          aria-label={t('switchTo', { theme: t(value) })}
          aria-pressed={theme === value}
        >
          <Icon className="size-4" />
        </Button>
      ))}
    </div>
  );
}

// Dropdown: theme options as radio items for an existing `DropdownMenuContent`
// (avatar menu in the app shell). Callers wrap it with their own label/separators.
export function ThemeMenuItems(): React.ReactNode {
  const { theme, setTheme } = useTheme();
  const mounted = useMounted();
  const t = useTranslations('common.theme');

  if (!mounted) return null;

  return (
    <DropdownMenuRadioGroup value={theme} onValueChange={setTheme}>
      {themes.map(({ value, icon: Icon }) => (
        <DropdownMenuRadioItem key={value} value={value} className="gap-2 cursor-pointer">
          <Icon className="size-4" />
          {t(value)}
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
}

// Mobile: Icon button that opens bottom sheet
export function ThemeToggleMobile(): React.ReactNode {
  const { theme, setTheme } = useTheme();
  const mounted = useMounted();
  const t = useTranslations('common.theme');
  const [open, setOpen] = useState(false);

  if (!mounted) {
    return <div className="size-11 rounded-lg bg-secondary/50 animate-pulse" />;
  }

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          size="icon-lg"
          className="border border-border/50 bg-secondary/50 text-foreground hover:bg-secondary"
          aria-label={t('toggle')}
        >
          <ThemeIcon theme={theme} />
        </Button>
      </SheetTrigger>
      <SheetContent side="bottom" className="rounded-t-lg">
        <SheetTitle className="text-center mb-4">{t('label')}</SheetTitle>
        <div className="flex flex-col gap-2">
          {themes.map(({ value, icon: Icon }) => (
            <Button
              key={value}
              variant="ghost"
              onClick={() => {
                setTheme(value);
                setOpen(false);
              }}
              className={cn(
                'w-full gap-3',
                theme === value
                  ? 'bg-accent/10 text-accent-link border border-accent/20'
                  : 'bg-secondary/50 text-foreground hover:bg-secondary',
              )}
            >
              <Icon className="size-5" />
              <span className="flex-1 text-left font-normal">{t(value)}</span>
              {theme === value && <Check className="size-5" />}
            </Button>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}

'use client';

import { useState } from 'react';
import Image from 'next/image';
import { ArrowLeft, Building2, Menu } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link, usePathname } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { MAIN_CONTENT_ID, SkipToContent } from '@/components/shared/skip-to-content';
import { ThemeToggleDesktop } from '@/components/theme/theme-toggle';
import { B2BAccessBoundary, B2BRouteLoading } from './b2b-states';
import { useB2BWorkspace } from './b2b-provider';
import { AssistantLauncher } from '@/components/assistant/assistant-launcher';
import { HeaderActionsSlot } from '@/components/shared/header-actions';

export function B2BShell({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading, organizations, invitations } = useB2BWorkspace();

  return (
    <>
      {isLoading ? (
        <B2BShellContent>
          <B2BRouteLoading />
        </B2BShellContent>
      ) : (
        <B2BAccessBoundary
          isAuthenticated={isAuthenticated}
          hasAccess={organizations.length > 0 || invitations.length > 0}
        >
          <B2BShellContent>{children}</B2BShellContent>
        </B2BAccessBoundary>
      )}
      {/* The signed-in user's own assistant (beta-gated inside); it has no cohort or student tools. */}
      <AssistantLauncher />
    </>
  );
}

function B2BShellContent({ children }: { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const t = useTranslations('b2b.common');

  return (
    <div className="min-h-screen bg-background">
      <SkipToContent />
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 border-r border-border bg-card lg:flex lg:flex-col">
        <B2BNavigation onNavigate={() => undefined} />
      </aside>

      <header className="safe-area-top-bar sticky top-0 z-40 box-content flex h-14 select-none items-center justify-between border-b border-border bg-card/95 px-4 backdrop-blur lg:hidden">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setMobileOpen(true)}
          aria-label={t('openMenu')}
          title={t('openMenu')}
        >
          <Menu className="size-5" />
        </Button>
        <Link href="/organizations" className="flex items-center gap-2">
          <ThemedLogo size={24} />
          <span className="font-display text-sm font-bold">TOPTECH</span>
        </Link>
        {/* Page actions (the assistant); min width keeps the logo centred when empty. */}
        <HeaderActionsSlot className="min-w-9 justify-end" />
      </header>

      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="flex w-80 flex-col p-0">
          <SheetHeader className="sr-only">
            <SheetTitle>{t('workspace')}</SheetTitle>
          </SheetHeader>
          <B2BNavigation onNavigate={() => setMobileOpen(false)} />
        </SheetContent>
      </Sheet>

      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="min-h-screen lg:ml-64 outline-none">
        <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</div>
      </main>
    </div>
  );
}

function B2BNavigation({ onNavigate }: { onNavigate: () => void }) {
  const t = useTranslations('b2b.common');
  const tTheme = useTranslations('common.theme');
  const pathname = usePathname();
  const { organizations, invitations } = useB2BWorkspace();

  return (
    <>
      <div className="flex h-16 items-center gap-3 border-b border-border px-4">
        <ThemedLogo size={28} />
        <p className="font-display text-sm font-bold text-foreground">TOPTECH</p>
      </div>

      <nav className="flex-1 overflow-y-auto p-3" aria-label={t('navigation')}>
        <B2BNavLink
          href="/organizations"
          label={t('organizations')}
          icon={Building2}
          active={pathname === '/organizations' || pathname === '/organizations/'}
          onNavigate={onNavigate}
          badge={invitations.length || undefined}
        />

        <div className="mt-1 space-y-1">
          {organizations.map(({ organization }) => (
            <B2BNavLink
              key={organization._id}
              href={`/organizations/${organization._id}`}
              label={organization.name}
              active={pathname.startsWith(`/organizations/${organization._id}`)}
              onNavigate={onNavigate}
            />
          ))}
        </div>
      </nav>

      <div className="space-y-2 border-t border-border p-3">
        <div className="flex items-center justify-between px-3">
          <span className="text-xs font-normal text-muted-foreground">{tTheme('label')}</span>
          <ThemeToggleDesktop />
        </div>
        <Button asChild variant="ghost" className="w-full justify-start text-muted-foreground">
          <Link href="/job-search" onClick={onNavigate}>
            <ArrowLeft className="size-4" />
            {t('backToApp')}
          </Link>
        </Button>
      </div>
    </>
  );
}

/** Decorative logo; the theme picks the light or dark artwork. */
function ThemedLogo({ size }: { size: number }) {
  return (
    <>
      <Image src="/images/toptechlogo.webp" alt="" width={size} height={size} className="rounded-full dark:hidden" />
      <Image
        src="/images/toptechlogo-dark.webp"
        alt=""
        width={size}
        height={size}
        className="hidden rounded-full dark:block"
      />
    </>
  );
}

function B2BNavLink({
  href,
  label,
  icon: Icon,
  active,
  badge,
  onNavigate,
}: {
  href: string;
  label: string;
  /** Organizations sit under their parent entry without one. */
  icon?: typeof Building2;
  active: boolean;
  badge?: number;
  onNavigate: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex min-h-11 items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors',
        active ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:bg-secondary/70 hover:text-foreground',
      )}
    >
      {Icon ? <Icon className="size-4 shrink-0" aria-hidden="true" /> : <span className="size-4 shrink-0" />}
      <span className="min-w-0 flex-1 truncate font-normal">{label}</span>
      {badge !== undefined && (
        <span className="flex min-w-5 items-center justify-center rounded-lg bg-accent px-1.5 py-0.5 text-xs font-bold text-accent-foreground">
          {badge}
        </span>
      )}
    </Link>
  );
}

'use client';

import { AuthGate } from '@/components/auth/auth-gate';
import { usePathname } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { ProfileNav } from './profile-nav';

/**
 * Frame of /profile and its subpages. Phones show one screen at a time: the
 * list, or the open subpage with its "Volver". From lg the list stays beside
 * the open subpage.
 */
export function ProfileShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isHub = pathname === '/profile';

  return (
    <AuthGate>
      <section className="py-6 md:py-12">
        <div className={cn('container mx-auto max-w-2xl px-4', !isHub && 'lg:max-w-5xl')}>
          {isHub ? (
            children
          ) : (
            <div className="lg:grid lg:grid-cols-3 lg:items-start lg:gap-8">
              <ProfileNav className="hidden lg:sticky lg:top-24 lg:block" />
              <div className="min-w-0 lg:col-span-2">{children}</div>
            </div>
          )}
        </div>
      </section>
    </AuthGate>
  );
}

import { RouteSkeleton } from '@/components/shared/route-skeleton';
import { cn } from '@/lib/utils';

const BLOCK = 'bg-muted animate-pulse motion-reduce:animate-none rounded-lg';

function Block({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn(BLOCK, className)} />;
}

/**
 * Shown while Convex confirms a signed-in session: the frame of the app
 * (sidebar on desktop, top bar and tab bar on phones) with a content
 * skeleton, so the screen never goes blank before the real shell appears.
 */
export function SignedInShellSkeleton(): React.ReactElement {
  return (
    <div className="min-h-screen bg-background">
      {/* Desktop sidebar frame */}
      <aside
        aria-hidden="true"
        className="fixed inset-y-0 left-0 hidden w-[240px] flex-col gap-3 border-r border-border bg-card p-4 lg:flex"
      >
        <Block className="mb-4 h-8 w-32" />
        {Array.from({ length: 9 }, (_, i) => (
          <Block key={i} className="h-9 w-full" />
        ))}
      </aside>

      {/* Mobile top bar frame */}
      <div
        aria-hidden="true"
        className="sticky top-0 flex h-14 items-center justify-between border-b border-border bg-card px-4 lg:hidden"
      >
        <Block className="size-8" />
        <Block className="h-5 w-24" />
        <Block className="size-8 rounded-full" />
      </div>

      <main className="lg:ml-[240px]">
        <RouteSkeleton variant="dashboard" />
      </main>

      {/* Mobile tab bar frame */}
      <div
        aria-hidden="true"
        className="fixed inset-x-0 bottom-0 flex h-14 items-center justify-around border-t border-border bg-card pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        {Array.from({ length: 4 }, (_, i) => (
          <Block key={i} className="h-8 w-12" />
        ))}
      </div>
    </div>
  );
}

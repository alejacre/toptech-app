import { useTranslations } from 'next-intl';
import type { FeatureKey } from '@/lib/constants/design-tokens';
import { cn } from '@/lib/utils';

export type RouteSkeletonVariant = 'feature' | 'dashboard' | 'profile' | 'profileSubpage' | 'wizard';

interface RouteSkeletonProps {
  variant: RouteSkeletonVariant;
  /** The tool the route belongs to, exposed as `data-feature` */
  feature?: FeatureKey;
}

const BLOCK = 'bg-muted animate-pulse motion-reduce:animate-none rounded-lg';

function Block({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn(BLOCK, className)} />;
}

/** Same shape as Block but tinted with the feature colour (falls back to bg-muted) */
function AccentBlock({ feature, className }: { feature?: FeatureKey; className?: string }) {
  const tint = feature ? 'bg-accent/10' : undefined;
  return <div aria-hidden="true" data-accent="" className={cn(BLOCK, tint, className)} />;
}

function CardFrame({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn('rounded-lg border border-border bg-card p-6', className)}>{children}</div>;
}

/** Mirrors FeaturePageShell: centered title and subtitle (no eyebrow), then the form card */
function FeatureSkeleton() {
  return (
    <div className="container mx-auto max-w-5xl px-4 py-4 md:py-8">
      <div className="mb-6 flex flex-col items-center gap-3 md:mb-8">
        <Block className="h-8 w-3/4 max-w-md md:h-10" />
        <Block className="h-4 w-2/3 max-w-sm" />
      </div>
      <CardFrame className="space-y-5">
        <div className="space-y-2">
          <Block className="h-4 w-32" />
          <Block className="h-10 w-full" />
        </div>
        <div className="space-y-2">
          <Block className="h-4 w-40" />
          <Block className="h-24 w-full" />
        </div>
        <Block className="h-11 w-44" />
      </CardFrame>
    </div>
  );
}

/** Mirrors RoadmapPage + RoadmapJourneyContent: title, next-step card, panels */
function DashboardSkeleton() {
  return (
    <div className="container mx-auto max-w-5xl px-4 py-6 md:py-10">
      <Block className="mb-6 h-8 w-48 md:h-9" />
      <div className="space-y-6">
        <CardFrame className="flex items-start gap-4 p-5 sm:p-6">
          <Block className="size-12 shrink-0" />
          <div className="flex-1 space-y-2">
            <Block className="h-3 w-40" />
            <Block className="h-5 w-56" />
            <Block className="h-4 w-full max-w-md" />
            <Block className="mt-4 h-10 w-40" />
          </div>
        </CardFrame>
        <CardFrame className="space-y-3">
          <Block className="h-5 w-44" />
          <Block className="h-2 w-full rounded-full" />
          <Block className="h-4 w-2/3" />
        </CardFrame>
        <CardFrame className="space-y-3">
          <Block className="h-5 w-52" />
          {Array.from({ length: 3 }, (_, i) => (
            <Block key={i} className="h-14 w-full" />
          ))}
        </CardFrame>
      </div>
    </div>
  );
}

/**
 * Mirrors the profile list (avatar and title, then two groups of rows). It
 * renders inside the profile frame, which already sets the page width.
 */
function ProfileSkeleton() {
  return (
    <div className="space-y-4">
      <div className="mb-6 flex items-center gap-4">
        <Block className="size-20 rounded-full" />
        <div className="space-y-2">
          <Block className="h-9 w-48" />
          <AccentBlock feature="profile" className="h-4 w-40" />
        </div>
      </div>
      {[4, 3].map((rows) => (
        <CardFrame key={rows} className="space-y-3 p-4">
          {Array.from({ length: rows }, (_, i) => (
            <Block key={i} className="h-10 w-full" />
          ))}
        </CardFrame>
      ))}
    </div>
  );
}

/** Mirrors a profile subpage: the back link, its title, then one card. */
function ProfileSubpageSkeleton() {
  return (
    <div className="space-y-4">
      <Block className="h-5 w-24" />
      <Block className="h-8 w-56" />
      <CardFrame className="space-y-3 p-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Block key={i} className="h-10 w-full" />
        ))}
      </CardFrame>
    </div>
  );
}

/** Mirrors the onboarding wizard: title/subtitle, progress bar, question with option cards */
function WizardSkeleton() {
  return (
    <div className="mx-auto max-w-2xl space-y-6 px-4 py-8">
      <div className="space-y-2">
        <Block className="h-8 w-64 md:h-9" />
        <Block className="h-4 w-80 max-w-full" />
      </div>
      <div className="space-y-1.5">
        <AccentBlock feature="profile" className="h-1.5 w-full rounded-full" />
        <Block className="h-3 w-24" />
      </div>
      <CardFrame className="space-y-4">
        <Block className="h-5 w-3/4" />
        <div className="space-y-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Block key={i} className="h-12 w-full" />
          ))}
        </div>
        <div className="flex justify-between pt-2">
          <Block className="h-10 w-24" />
          <Block className="h-10 w-32" />
        </div>
      </CardFrame>
    </div>
  );
}

const VARIANTS: Record<RouteSkeletonVariant, (props: { feature?: FeatureKey }) => React.ReactElement> = {
  feature: FeatureSkeleton,
  dashboard: DashboardSkeleton,
  profile: ProfileSkeleton,
  profileSubpage: ProfileSubpageSkeleton,
  wizard: WizardSkeleton,
};

/**
 * Layout-shaped loading state for route `loading.tsx` files. Blocks mirror the
 * real page so the content does not jump when it streams in; assistive tech gets
 * a single polite "loading" announcement instead of a spinner.
 */
export function RouteSkeleton({ variant, feature }: RouteSkeletonProps) {
  const t = useTranslations('common.loading');
  const Variant = VARIANTS[variant];

  return (
    <div role="status" aria-live="polite" aria-busy="true" data-variant={variant} data-feature={feature}>
      <span className="sr-only">{t('default')}</span>
      <Variant feature={feature} />
    </div>
  );
}

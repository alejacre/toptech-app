import { CopyButton } from '@/components/shared/copy-button';
import { LockedSlot } from '@/components/shared/free-preview-lock';

interface BeforeAfterProps {
  beforeLabel: string;
  before?: string;
  afterLabel: string;
  after?: string;
  /** Free plan: the rewrite exists but was left out of this roast. */
  lockedLabels?: { label: string; cta: string };
}

/** Current text and, under it, the suggested rewrite (tinted, copyable). */
export function BeforeAfter({
  beforeLabel,
  before,
  afterLabel,
  after,
  lockedLabels,
}: BeforeAfterProps): React.ReactNode {
  return (
    <div className="space-y-3">
      {before && (
        <div>
          <p className="mb-1 text-xs text-muted-foreground">{beforeLabel}</p>
          <p className="break-words text-base text-muted-foreground md:text-sm">{before}</p>
        </div>
      )}
      {lockedLabels && !after && <LockedSlot feature="cv" label={lockedLabels.label} cta={lockedLabels.cta} />}
      {after && (
        <div className="flex items-start justify-between gap-3 rounded-lg bg-success/10 p-3">
          <div className="min-w-0">
            <p className="mb-1 text-xs text-muted-foreground">{afterLabel}</p>
            <p className="break-words text-base text-foreground md:text-sm">{after}</p>
          </div>
          <CopyButton text={after} />
        </div>
      )}
    </div>
  );
}

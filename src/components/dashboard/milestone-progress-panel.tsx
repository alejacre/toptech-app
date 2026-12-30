'use client';

import { useState } from 'react';
import { useMutation } from 'convex/react';
import { Check, Circle, CircleSlash2, Clock3, Loader2, Lock } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { api } from '../../../convex/_generated/api';
import { Button } from '@/components/ui/button';
import { useRouter } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { STATUS_COLORS, type StatusColorKey } from '@/lib/constants/design-tokens';
import { useJourneyProgress } from '@/lib/contexts/journey-progress';
import { getTool, type MilestoneProgress, type ToolId } from '@/lib/tool-catalogue';

type Milestone = MilestoneProgress['milestones'][number];
type MilestoneStatus = 'in_progress' | 'completed';

// Done is success and in progress is accent. Waived is resolved without work,
// so it stays neutral but drops the fill (outline) to read apart from pending.
const STATUS_TONE: Partial<Record<Milestone['status'], StatusColorKey>> = {
  completed: 'success',
  in_progress: 'accent',
};

/** The tool that works on each milestone; a certification is done outside the app. */
const MILESTONE_TOOL: Partial<Record<Milestone['type'], ToolId>> = { cv: 'cvRoast', linkedin: 'brandBoost' };

export function getMilestoneActionHref(type: Milestone['type']): string | undefined {
  const tool = MILESTONE_TOOL[type];
  return tool && getTool(tool).href;
}

function StatusIcon({ status }: { status: Milestone['status'] }) {
  if (status === 'completed') return <Check className="size-3.5" aria-hidden="true" />;
  if (status === 'waived') return <CircleSlash2 className="size-3.5" aria-hidden="true" />;
  if (status === 'locked') return <Lock className="size-3.5" aria-hidden="true" />;
  if (status === 'in_progress') return <Clock3 className="size-3.5" aria-hidden="true" />;
  return <Circle className="size-3.5" aria-hidden="true" />;
}

function MilestoneRow({
  milestone,
  updating,
  onUpdate,
}: {
  milestone: Milestone;
  updating: boolean;
  onUpdate: (milestone: Milestone, status: MilestoneStatus) => void;
}) {
  const t = useTranslations('dashboard.milestones');
  const locale = useLocale();
  const tone = STATUS_TONE[milestone.status];
  const colors = tone ? STATUS_COLORS[tone] : undefined;
  const locked = milestone.status === 'locked';
  const inProgress = milestone.status === 'in_progress';
  const canUpdate = milestone.status === 'available' || inProgress;
  const actionHref = getMilestoneActionHref(milestone.type);
  const continuesFeature = inProgress && actionHref !== undefined;
  const dateFormatter = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });
  const scope =
    milestone.scope === 'cohort' && milestone.cohortName
      ? t('cohortScope', { name: milestone.cohortName })
      : milestone.scope === 'organization' && milestone.organizationName
        ? t('organizationScope', { name: milestone.organizationName })
        : null;

  return (
    <li className="flex flex-wrap items-start gap-3 py-4 first:pt-0 last:pb-0">
      <div className="min-w-48 flex-1">
        <p className="text-sm font-normal text-foreground">{milestone.title ?? t(milestone.type)}</p>
        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span className={cn('inline-flex items-center gap-1 font-normal', colors?.text)}>
            <StatusIcon status={milestone.status} />
            {t(milestone.status)}
          </span>
          {!milestone.required && <span>{t('optional')}</span>}
          {scope && <span>{scope}</span>}
        </div>
        {milestone.dueAt !== undefined && (
          <p className={cn('mt-1 text-xs text-muted-foreground', milestone.overdue && 'font-normal text-destructive')}>
            {milestone.overdue
              ? t('overdue', { date: dateFormatter.format(milestone.dueAt) })
              : t('dueDate', { date: dateFormatter.format(milestone.dueAt) })}
          </p>
        )}
        {locked && milestone.availableAt !== undefined && (
          <p className="mt-1 text-xs text-muted-foreground">
            {t('availableOn', { date: dateFormatter.format(milestone.availableAt) })}
          </p>
        )}
      </div>
      {canUpdate && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={updating}
          onClick={() => onUpdate(milestone, inProgress && !continuesFeature ? 'completed' : 'in_progress')}
        >
          {updating && <Loader2 className="size-4 animate-spin" />}
          {t(continuesFeature ? 'continueAction' : inProgress ? 'completeAction' : 'startAction')}
        </Button>
      )}
    </li>
  );
}

export function MilestoneProgressView({
  progress,
  updatingId,
  onUpdate,
}: {
  progress: MilestoneProgress;
  updatingId?: string;
  onUpdate: (milestone: Milestone, status: MilestoneStatus) => void;
}) {
  const t = useTranslations('dashboard.milestones');
  return (
    <section
      data-testid="milestone-progress"
      className="rounded-lg border border-border bg-card p-5 sm:p-6"
      aria-labelledby="milestone-progress-title"
    >
      <h2 id="milestone-progress-title" className="font-display text-lg font-bold text-foreground">
        {t('title')}
      </h2>
      <p className="mb-2 mt-1 text-sm text-muted-foreground">
        {t('summary', { resolved: progress.resolvedCount, total: progress.totalCount })}
      </p>
      <div
        className="mb-5 h-2 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label={t('progressLabel', { resolved: progress.resolvedCount, total: progress.totalCount })}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress.progressPercent}
      >
        <div
          className="h-full rounded-full bg-accent transition-[width] duration-300"
          style={{ width: `${progress.progressPercent}%` }}
        />
      </div>
      <ul className="divide-y divide-border">
        {progress.milestones.map((milestone) => (
          <MilestoneRow
            key={milestone.id}
            milestone={milestone}
            updating={updatingId === milestone.id}
            onUpdate={onUpdate}
          />
        ))}
      </ul>
    </section>
  );
}

/**
 * Personal fallback milestones ("Analiza tu currículum", "Analiza tu LinkedIn")
 * repeat the journey's CV Roast and Brand Boost steps, so the panel only
 * appears when an organization or cohort assigns milestones of its own.
 */
function hasProgramMilestones(progress: MilestoneProgress): boolean {
  return progress.milestones.some((milestone) => milestone.scope !== 'personal');
}

export function MilestoneProgressPanel() {
  const t = useTranslations('dashboard.milestones');
  const router = useRouter();
  const { milestones, isLoading } = useJourneyProgress();
  const updateMine = useMutation(api.milestones.updateMine);
  const [updatingId, setUpdatingId] = useState<string>();
  const [error, setError] = useState(false);

  if (isLoading || !milestones) {
    return null;
  }

  if (!hasProgramMilestones(milestones)) return null;

  const handleUpdate = async (milestone: Milestone, status: MilestoneStatus) => {
    setUpdatingId(milestone.id);
    setError(false);
    try {
      await updateMine({
        templateId: milestone.templateId,
        key: milestone.templateId ? undefined : milestone.key,
        status,
      });
      const actionHref = getMilestoneActionHref(milestone.type);
      if (status === 'in_progress' && actionHref) {
        router.push(actionHref);
      }
    } catch {
      setError(true);
    } finally {
      setUpdatingId(undefined);
    }
  };

  return (
    <div className="space-y-2">
      <MilestoneProgressView progress={milestones} updatingId={updatingId} onUpdate={handleUpdate} />
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {t('updateError')}
        </p>
      )}
    </div>
  );
}

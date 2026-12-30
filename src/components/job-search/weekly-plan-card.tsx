'use client';

import { useEffect, useRef, useState } from 'react';
import { useMutation } from 'convex/react';
import { useTranslations } from 'next-intl';
import { Check, ChevronRight, Minus, Plus } from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { useJobSearchEvents } from '@/hooks/use-job-search-events';
import { cn } from '@/lib/utils';

export type JobSearchHome = NonNullable<typeof api.jobSearch.getHome._returnType>;
type Plan = JobSearchHome['plan'];
type Goal = Plan['goals'][number];

/** Goals a user can add while editing, in the order they are offered. */
const EDITABLE_GOALS = [
  'applications',
  'targetedApplications',
  'interviewPrep',
  'networking',
  'saveOffers',
  'cvReview',
] as const;

export function planPercent(goals: Goal[]): number {
  if (goals.length === 0) return 0;
  const total = goals.reduce((sum, goal) => sum + Math.min(1, goal.done / goal.target), 0);
  return Math.round((total / goals.length) * 100);
}

function StreakDots({ recent }: { recent: Plan['recent'] }) {
  const t = useTranslations('jobSearch.plan');
  return (
    <ol className="flex items-center gap-1.5" aria-label={t('recentWeeks')}>
      {recent.map((entry, index) => {
        const isCurrent = index === recent.length - 1;
        return (
          <li
            key={entry.weekStart}
            aria-label={t(entry.met ? 'weekMet' : isCurrent ? 'weekCurrent' : 'weekMissed')}
            className={cn(
              'flex size-6 items-center justify-center rounded-full border',
              entry.met ? 'border-accent bg-accent text-accent-foreground' : 'border-border',
              isCurrent && !entry.met && 'border-accent',
            )}
          >
            {entry.met && <Check className="size-3.5" aria-hidden="true" />}
          </li>
        );
      })}
    </ol>
  );
}

function GoalEditor({ plan, onDone }: { plan: Plan; onDone: () => void }) {
  const t = useTranslations('jobSearch.plan');
  const save = useMutation(api.jobSearch.setWeeklyGoals);
  const [targets, setTargets] = useState<Record<string, number>>(() =>
    Object.fromEntries(plan.goals.map((goal) => [goal.type, goal.target])),
  );
  const [error, setError] = useState(false);
  const chosen = EDITABLE_GOALS.filter((type) => targets[type] !== undefined);

  async function submit(goals: { type: string; target: number }[] | null) {
    setError(false);
    try {
      await save({ goals });
      onDone();
    } catch {
      setError(true);
    }
  }

  return (
    <div className="mt-1 space-y-3">
      <div className="divide-y divide-border">
        {EDITABLE_GOALS.map((type) => {
          const target = targets[type];
          const on = target !== undefined;
          return (
            <div key={type} className="flex min-h-14 items-center gap-2 py-2">
              <label htmlFor={`goal-${type}`} className="flex min-h-11 flex-1 items-center gap-2 text-sm sm:min-h-0">
                <Checkbox
                  id={`goal-${type}`}
                  checked={on}
                  disabled={!on && chosen.length >= 5}
                  onCheckedChange={(checked) =>
                    setTargets((prev) => {
                      const next = { ...prev };
                      if (checked) next[type] = 1;
                      else delete next[type];
                      return next;
                    })
                  }
                />
                {t(`goalNames.${type}`)}
              </label>
              {on && (
                <div className="flex items-center gap-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={t('less')}
                    disabled={target <= 1}
                    onClick={() => setTargets((prev) => ({ ...prev, [type]: target - 1 }))}
                  >
                    <Minus aria-hidden="true" />
                  </Button>
                  <span className="w-6 text-center text-sm font-bold tabular-nums">{target}</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={t('more')}
                    disabled={target >= 20}
                    onClick={() => setTargets((prev) => ({ ...prev, [type]: target + 1 }))}
                  >
                    <Plus aria-hidden="true" />
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {t('saveError')}
        </p>
      )}
      <div className="flex flex-wrap gap-2 pt-1">
        <Button
          type="button"
          size="sm"
          disabled={chosen.length === 0}
          onClick={() => void submit(chosen.map((type) => ({ type, target: targets[type] })))}
        >
          {t('save')}
        </Button>
        {plan.isCustom && (
          <Button type="button" variant="outline" size="sm" onClick={() => void submit(null)}>
            {t('reset')}
          </Button>
        )}
        <Button type="button" variant="ghost" size="sm" onClick={onDone}>
          {t('cancel')}
        </Button>
      </div>
    </div>
  );
}

/**
 * Showing the plan acknowledges its progress on the server once per change,
 * which is when goal completions and a kept streak reach analytics. Both the
 * home summary and the full plan page show it, so both call this.
 */
function usePlanAck(plan: Plan) {
  const ack = useMutation(api.jobSearch.ackPlanProgress);
  const track = useJobSearchEvents();
  const signature = `${plan.weekStart}:${plan.goals.map((g) => `${g.type}${g.done}`).join(',')}`;
  const lastAck = useRef<string | null>(null);

  useEffect(() => {
    if (lastAck.current === signature) return;
    lastAck.current = signature;
    ack({})
      .then((result) => {
        for (const goal of result.newlyCompleted) track('weekly_plan_goal_completed', { goal }, { persist: false });
        if (result.streakKept) track('streak_week_kept', { weeks: plan.streak }, { persist: false });
      })
      .catch(() => {});
  }, [signature, ack, track, plan.streak]);
}

function PlanProgress({ percent, className }: { percent: number; className?: string }) {
  const t = useTranslations('jobSearch.plan');
  return (
    <div
      className={cn('h-1.5 overflow-hidden rounded-full bg-muted', className)}
      role="progressbar"
      aria-label={t('progressLabel')}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
    >
      <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${percent}%` }} />
    </div>
  );
}

/**
 * "Plan de la semana", X of N, on the home: one row that opens the full plan
 * (/job-search/plan), where the goals are logged and edited.
 */
export function WeeklyPlanSummary({ plan, className }: { plan: Plan; className?: string }) {
  const t = useTranslations('jobSearch.plan');
  usePlanAck(plan);
  const metCount = plan.goals.filter((goal) => goal.met).length;

  return (
    <section
      aria-labelledby="weekly-plan-summary-title"
      className={cn('rounded-lg border border-border bg-card', className)}
    >
      <Link
        href="/job-search/plan"
        className="flex min-h-14 items-center gap-3 rounded-lg p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="weekly-plan-summary-title" className="text-sm font-bold text-foreground">
              {t('summaryTitle')}
            </h2>
            <span className="text-xs font-bold tabular-nums text-muted-foreground">
              {t('summary', { done: metCount, total: plan.goals.length })}
            </span>
          </div>
          <PlanProgress percent={planPercent(plan.goals)} className="mt-2" />
          {plan.streak > 0 && (
            <p className="mt-1.5 text-2xs text-muted-foreground">{t('streak', { weeks: plan.streak })}</p>
          )}
        </div>
        <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </Link>
    </section>
  );
}

/**
 * "Tu plan de esta semana" (/job-search/plan): goals from the profile (or the
 * user's own), what is done this week, the streak in weeks, and +1 for goals
 * with no product signal (networking).
 */
export function WeeklyPlanCard({ plan, className }: { plan: Plan; className?: string }) {
  const t = useTranslations('jobSearch.plan');
  const logManual = useMutation(api.jobSearch.logManualGoal);
  const [editing, setEditing] = useState(false);
  const [logging, setLogging] = useState(false);
  const [logError, setLogError] = useState(false);
  // Synchronous guard: a double tap lands before the disabled render.
  const loggingRef = useRef(false);
  const metCount = plan.goals.filter((goal) => goal.met).length;
  usePlanAck(plan);

  const percent = planPercent(plan.goals);

  async function logOne(type: string) {
    if (loggingRef.current) return;
    loggingRef.current = true;
    setLogging(true);
    setLogError(false);
    try {
      await logManual({ type, delta: 1 });
    } catch {
      setLogError(true);
    } finally {
      loggingRef.current = false;
      setLogging(false);
    }
  }

  return (
    <section
      aria-labelledby="weekly-plan-title"
      className={cn('flex flex-col rounded-lg border border-border bg-card p-5', className)}
    >
      <div className="flex items-start justify-between gap-3">
        <h1 id="weekly-plan-title" className="font-display text-lg font-extrabold text-foreground">
          {t('title')}
        </h1>
        {plan.recent.length > 1 && (
          <div className="flex flex-col items-end gap-1">
            <StreakDots recent={plan.recent} />
            {plan.streak > 0 && <p className="text-2xs text-muted-foreground">{t('streak', { weeks: plan.streak })}</p>}
          </div>
        )}
      </div>
      <p className="mt-3 text-xs text-muted-foreground">{t('summary', { done: metCount, total: plan.goals.length })}</p>
      <PlanProgress percent={percent} className="mb-3 mt-1.5" />

      {editing ? (
        <GoalEditor plan={plan} onDone={() => setEditing(false)} />
      ) : (
        <ul className="divide-y divide-border">
          {plan.goals.map((goal) => (
            <li key={goal.type} className="flex min-h-12 items-center gap-3 py-2">
              <span
                className={cn(
                  'flex size-6 shrink-0 items-center justify-center rounded-full border',
                  goal.met ? 'border-success bg-success text-success-foreground' : 'border-border',
                )}
                aria-hidden="true"
              >
                {goal.met && <Check className="size-3.5" />}
              </span>
              <span className="flex-1 text-sm text-foreground">{t(`goals.${goal.type}`, { count: goal.target })}</span>
              {goal.manual && !goal.met && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  aria-label={t('logOne', { goal: t(`goalNames.${goal.type}`) })}
                  disabled={logging}
                  onClick={() => void logOne(goal.type)}
                >
                  +1
                </Button>
              )}
              <span
                className={cn('text-xs font-bold tabular-nums', goal.met ? 'text-success' : 'text-muted-foreground')}
              >
                {`${Math.min(goal.done, goal.target)}/${goal.target}`}
              </span>
            </li>
          ))}
        </ul>
      )}
      {!editing && logError && (
        <p role="alert" className="text-xs text-destructive">
          {t('logError')}
        </p>
      )}

      {!editing && (
        <div className="mt-auto flex flex-wrap items-center gap-2 pt-3">
          {!plan.isCustom && (
            <p className="text-xs text-muted-foreground">
              {t('defaultNote', { profile: t(`profiles.${plan.planProfile}`) })}
            </p>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setEditing(true)}
            className="ml-auto text-accent-link"
          >
            {t('edit')}
          </Button>
        </div>
      )}
    </section>
  );
}

'use client';

import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { useLocale, useTranslations } from 'next-intl';
import { Loader2, RotateCcw, Undo2, X } from 'lucide-react';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import Loading from '@/components/loading';
import { StickyBottomBar } from '@/components/shared/sticky-bottom-bar';
import { useAiJob } from '@/hooks/use-ai-job';
import { useEntitlements } from '@/hooks/use-entitlements';
import { useToolPrefill } from '@/hooks/use-tool-prefill';
import { roleKey, type DiscardedRole, type SelfMapRole } from '@/lib/self-mapping/normalize';
import { readPendingDiscards, writePendingDiscards } from '@/lib/self-mapping/pending-discards';
import { cn } from '@/lib/utils';
import { PLAN_LIMIT_CODE } from '@/lib/api/api-error';
import type { SelfMappingPreferences } from '@/lib/ai/prompts/self-mapping-prompts';
import { formatMoney } from '@/lib/utils/format-price';
import { EMPTY_PREFERENCES, PreferencesForm } from './preferences-form';
import { RoleBrowser } from './role-browser';

type Problem = 'noCv' | 'noUses' | 'noRefinements' | 'targetsFull' | 'removeFailed' | 'refused' | 'failed';
type Outcome = { jobId: Id<'aiJobs'> } | { problem: Problem; refusal?: string };
type SelfMap = NonNullable<typeof api.selfMaps.getLatest._returnType>;

/** POST a Self Mapping route and read why it refused, if it did. */
async function postJob(url: string, body: unknown): Promise<Outcome> {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as { jobId?: Id<'aiJobs'>; code?: string; error?: string };
    if (res.ok) return data.jobId ? { jobId: data.jobId } : { problem: 'failed' };
    if (data.code === 'no_cv') return { problem: 'noCv' };
    if (data.code === 'no_refinements_left') return { problem: 'noRefinements' };
    if (data.code === PLAN_LIMIT_CODE) return { problem: 'noUses' };
    // A refusal (failed-attempt cap, usage ceiling) comes already translated from the route.
    if (res.status === 429 && data.error) return { problem: 'refused', refusal: data.error };
    return { problem: 'failed' };
  } catch {
    return { problem: 'failed' };
  }
}

function ProblemAlert({ problem, refusal }: { problem: Problem; refusal: string | null }) {
  const t = useTranslations('tools.selfMapping.problems');
  return (
    <div role="alert" className="rounded-lg border border-border bg-card p-4 text-sm">
      <p className="font-bold">{t(`${problem}.title`)}</p>
      <p className="text-muted-foreground">{problem === 'refused' ? refusal : t(`${problem}.body`)}</p>
      {problem === 'noCv' && (
        <Button asChild size="sm" className="mt-3">
          <Link href="/resume-builder">{t('noCv.cta')}</Link>
        </Button>
      )}
      {problem === 'noUses' && (
        <Button asChild size="sm" className="mt-3">
          <Link href="/pricing">{t('noUses.cta')}</Link>
        </Button>
      )}
    </div>
  );
}

function TargetRoles({
  targets,
  onRemoveFailed,
}: {
  targets: { _id: Id<'targetRoles'>; title: string }[];
  onRemoveFailed: () => void;
}) {
  const t = useTranslations('tools.selfMapping.targets');
  const removeTarget = useMutation(api.selfMaps.removeTargetRole);
  async function remove(id: Id<'targetRoles'>) {
    try {
      await removeTarget({ id });
    } catch {
      onRemoveFailed();
    }
  }
  return (
    <section aria-labelledby="target-roles" className="rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="target-roles" className="text-sm font-bold">
          {t('title')}
        </h2>
        <span className="text-xs text-muted-foreground">{t('count', { count: targets.length })}</span>
      </div>
      {targets.length === 0 ? (
        <p className="mt-1 text-sm text-muted-foreground">{t('empty')}</p>
      ) : (
        <ul className="mt-2 flex flex-wrap gap-2">
          {targets.map((target) => (
            <li key={target._id} className="flex items-center gap-1 rounded-full bg-muted py-1 pl-3 pr-1 text-sm">
              {target.title}
              <button
                type="button"
                onClick={() => void remove(target._id)}
                aria-label={t('remove', { title: target.title })}
                className="flex items-center justify-center rounded-full p-1 hover:bg-secondary max-md:-my-3 max-md:min-h-11 max-md:min-w-11"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function PreferenceSummary({ preferences, onNewMap }: { preferences: SelfMap['preferences']; onNewMap: () => void }) {
  const t = useTranslations('tools.selfMapping');
  const locale = useLocale();
  const place = [t(`form.modes.${preferences.workMode}`), preferences.location].filter(Boolean).join(', ');
  const facts = [
    { label: t('prefs.wants'), value: preferences.wants },
    { label: t('prefs.avoid'), value: preferences.avoid },
    { label: t('prefs.workMode'), value: place },
    {
      label: t('prefs.salary'),
      value:
        preferences.targetSalary &&
        formatMoney(preferences.targetSalary, preferences.currencyCode, locale, { maxFractionDigits: 0 }),
    },
  ].filter((fact) => fact.value);
  return (
    <div className="flex flex-wrap items-end gap-x-8 gap-y-3 text-sm">
      <dl className="contents">
        {facts.map(({ label, value }) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      <Button variant="outline" size="sm" className="sm:ml-auto" onClick={onNewMap}>
        {t('prefs.newMap')}
      </Button>
    </div>
  );
}

function RecomputeBar({
  pending,
  refinementsLeft,
  busy,
  onUndo,
  onRecompute,
}: {
  pending: number;
  refinementsLeft: number;
  busy: boolean;
  onUndo: () => void;
  onRecompute: () => void;
}) {
  const t = useTranslations('tools.selfMapping.recompute');
  const disabled = busy || refinementsLeft <= 0;
  return (
    <>
      <div className="hidden flex-wrap items-center gap-3 rounded-lg border border-border bg-card p-3 text-sm md:flex">
        <span className="font-bold">{t('pending', { count: pending })}</span>
        <span className="text-muted-foreground">
          {refinementsLeft > 0 ? t('left', { count: refinementsLeft }) : t('none')}
        </span>
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="ghost" onClick={onUndo}>
            <Undo2 aria-hidden /> {t('undo')}
          </Button>
          <Button size="sm" disabled={disabled} onClick={onRecompute}>
            <RotateCcw aria-hidden /> {t('cta')}
          </Button>
        </div>
      </div>
      {/* Below md the action stays in reach while the user scrolls the list. */}
      <StickyBottomBar className="space-y-2">
        <p className="text-xs text-muted-foreground">
          {refinementsLeft > 0 ? t('left', { count: refinementsLeft }) : t('none')}
        </p>
        <div className="flex gap-2">
          <Button variant="outline" onClick={onUndo}>
            <Undo2 aria-hidden /> {t('undo')}
          </Button>
          <Button className="flex-1" disabled={disabled} onClick={onRecompute}>
            <RotateCcw aria-hidden /> {t('ctaCount', { count: pending })}
          </Button>
        </div>
      </StickyBottomBar>
    </>
  );
}

/** Shown in place of the recompute bar while the recompute runs; the list stays on screen. */
function RecomputeStatus({ discarded }: { discarded: DiscardedRole[] }) {
  const t = useTranslations('tools.selfMapping.recompute');
  const locale = useLocale();
  const roles = new Intl.ListFormat(locale, { type: 'conjunction' }).format(discarded.map((d) => d.title));
  return (
    <p role="status" className="flex items-center gap-2 rounded-lg border border-border bg-card p-3 text-sm">
      <Loader2 className="size-4 shrink-0 animate-spin text-accent-link" aria-hidden />
      {discarded.length > 0 ? t('running', { roles }) : t('runningGeneric')}
    </p>
  );
}

/** One line after a recompute: the roles it added, with their fit. */
function RecomputeSummary({ added, onDismiss }: { added: SelfMapRole[]; onDismiss: () => void }) {
  const t = useTranslations('tools.selfMapping.recompute');
  const locale = useLocale();
  const roles = new Intl.ListFormat(locale, { type: 'conjunction' }).format(
    added.map((r) => t('summaryItem', { title: r.title, fit: r.fit })),
  );
  return (
    <div role="status" className="flex items-start gap-2 rounded-lg border border-border bg-card p-3 text-sm">
      <p className="flex-1">{added.length > 0 ? t('summary', { count: added.length, roles }) : t('summaryNone')}</p>
      <button
        type="button"
        onClick={onDismiss}
        aria-label={t('dismiss')}
        className="flex items-center justify-center rounded-full p-1 hover:bg-muted max-md:-my-3 max-md:min-h-11 max-md:min-w-11"
      >
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}

type JobKind = 'map' | 'refine';
type RefineBase = { mapId: Id<'selfMaps'>; updatedAt: number; keys: string[] };

export function SelfMappingHome() {
  const t = useTranslations('tools.selfMapping');
  const locale = useLocale();
  const map = useQuery(api.selfMaps.getLatest);
  const targets = useQuery(api.selfMaps.listTargetRoles) ?? [];
  const resumes = useQuery(api.resumeDocuments.getMyRecent);
  const roasts = useQuery(api.cvRoasts.getMyRecent);
  const activeMapJob = useQuery(api.aiJobs.getLatestActive, { type: 'selfMapping' });
  const activeRefineJob = useQuery(api.aiJobs.getLatestActive, { type: 'selfMappingRefine' });
  const remaining = useEntitlements()?.remainingByFeature?.selfMapping;
  const prefill = useToolPrefill();
  const saveTarget = useMutation(api.selfMaps.saveTargetRole);

  const [startedJob, setStartedJob] = useState<{ id: Id<'aiJobs'>; kind: JobKind } | null>(null);
  // A job found running (e.g. after a reload) is adopted once: the active
  // query drops it when it settles, and its completion or failure must still land.
  const [adoptedJobId, setAdoptedJobId] = useState<Id<'aiJobs'> | null>(null);
  // What the user last submitted, so a failed map does not empty the form.
  const [lastPreferences, setLastPreferences] = useState<SelfMappingPreferences | null>(null);
  const [problem, setProblem] = useState<{ problem: Problem; refusal?: string } | null>(null);
  const [editing, setEditing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [pendingState, setPendingState] = useState<{ mapId: Id<'selfMaps'>; items: DiscardedRole[] } | null>(null);
  // The map as it was when the recompute started, to tell the user what it added.
  const [refineBase, setRefineBase] = useState<RefineBase | null>(null);

  const activeJob = activeRefineJob
    ? { id: activeRefineJob.jobId, kind: 'refine' as const }
    : activeMapJob
      ? { id: activeMapJob.jobId, kind: 'map' as const }
      : null;
  if (!startedJob && activeJob && activeJob.id !== adoptedJobId) {
    setAdoptedJobId(activeJob.id);
    setStartedJob(activeJob);
  }
  const jobKind: JobKind = startedJob?.kind ?? activeJob?.kind ?? 'map';
  const job = useAiJob(startedJob?.id ?? activeJob?.id ?? null, {
    onComplete: () => {
      setStartedJob(null);
      setPending([]);
      setEditing(false);
    },
    onFail: () => {
      setStartedJob(null);
      setProblem({ problem: 'failed' });
    },
  });

  // Pending discards are per map and survive a reload (sessionStorage).
  if (map && pendingState?.mapId !== map._id) {
    setPendingState({ mapId: map._id, items: readPendingDiscards(map._id, map.roles) });
  }
  const pending = map && pendingState?.mapId === map._id ? pendingState.items : [];
  function setPending(next: DiscardedRole[] | ((prev: DiscardedRole[]) => DiscardedRole[])) {
    if (!map) return;
    const mapId = map._id;
    // Functional update: two discards confirmed before a re-render must both stay.
    setPendingState((state) => {
      const prev = state?.mapId === mapId ? state.items : [];
      const items = typeof next === 'function' ? next(prev) : next;
      writePendingDiscards(mapId, items); // idempotent, safe if React replays the updater
      return { mapId, items };
    });
  }

  const refining = job.isLoading && jobKind === 'refine' && !!map;
  // The map does not change while its recompute runs; the job and its new roles land in one transaction.
  if (refining && map && (refineBase?.mapId !== map._id || refineBase.updatedAt !== map.updatedAt)) {
    setRefineBase({ mapId: map._id, updatedAt: map.updatedAt, keys: map.roles.map((r) => roleKey(r.title)) });
  }

  async function run(url: string, body: unknown, kind: JobKind) {
    setProblem(null);
    setSubmitting(true);
    const outcome = await postJob(url, body);
    setSubmitting(false);
    if ('jobId' in outcome) {
      setAdoptedJobId(outcome.jobId);
      setStartedJob({ id: outcome.jobId, kind });
    } else setProblem(outcome);
  }

  async function save(title: string, selfMapId: Id<'selfMaps'>) {
    try {
      await saveTarget({ title, selfMapId });
    } catch {
      // The only expected refusal: five targets already (e.g. saved from another tab).
      setProblem({ problem: 'targetsFull' });
    }
  }

  if (map === undefined) {
    return (
      <div key="skeleton" className="space-y-6" aria-hidden="true">
        <div className="mx-auto h-10 w-72 animate-pulse rounded-lg bg-muted" />
        <div className="h-24 animate-pulse rounded-lg bg-muted" />
        <div className="h-96 animate-pulse rounded-lg bg-muted" />
      </div>
    );
  }

  const pendingKeys = new Set(pending.map((p) => roleKey(p.title)));
  const mapping = job.isLoading && !refining;
  const showForm = !mapping && !refining && (!map || editing);
  // Without a CV the form would only end in "no CV": say it before the user types.
  const noCv = resumes !== undefined && roasts !== undefined && resumes.length === 0 && roasts.length === 0;
  const added =
    map && refineBase && !refining && refineBase.mapId === map._id && map.updatedAt > refineBase.updatedAt
      ? map.roles.filter((r) => !refineBase.keys.includes(roleKey(r.title)))
      : null;

  return (
    <div className={cn('space-y-6', pending.length > 0 && !refining && 'max-md:pb-32')}>
      {/* Same header as the other tools (FeaturePageShell): centred title, no eyebrow repeating the tool name. */}
      <header className="text-center">
        <h1 className="mb-2 font-display text-2xl font-extrabold tracking-tight text-foreground text-balance md:mb-3 md:text-[clamp(1.75rem,5vw,2.5rem)]">
          {t('title')}
        </h1>
        <p className="text-base text-muted-foreground">{t('subtitle')}</p>
      </header>

      {showForm && noCv ? (
        <ProblemAlert problem="noCv" refusal={null} />
      ) : (
        problem && <ProblemAlert problem={problem.problem} refusal={problem.refusal ?? null} />
      )}
      <TargetRoles targets={targets} onRemoveFailed={() => setProblem({ problem: 'removeFailed' })} />
      {mapping && <Loading variant="selfMap" status={job.status} startedAt={job.createdAt} />}

      {showForm && !noCv && (
        <PreferencesForm
          initial={
            lastPreferences ??
            map?.preferences ?? { ...EMPTY_PREFERENCES, ...(prefill?.location && { location: prefill.location }) }
          }
          busy={submitting || (typeof remaining === 'number' && remaining <= 0)}
          onSubmit={(preferences: SelfMappingPreferences) => {
            setLastPreferences(preferences);
            void run('/api/self-mapping', { preferences, locale }, 'map');
          }}
          footer={
            <>
              {typeof remaining === 'number' && (
                <span className="text-xs text-muted-foreground">{t('form.usesLeft', { count: remaining })}</span>
              )}
              {map && (
                <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                  {t('form.back')}
                </Button>
              )}
            </>
          }
        />
      )}
      {showForm && noCv && map && (
        <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
          {t('form.back')}
        </Button>
      )}

      {!mapping && !showForm && map && (
        <>
          {refining && <RecomputeStatus discarded={pending} />}
          <div
            inert={refining}
            aria-busy={refining}
            data-testid="self-map-results"
            className={cn('space-y-6 transition-opacity', refining && 'pointer-events-none opacity-50')}
          >
            <PreferenceSummary preferences={map.preferences} onNewMap={() => setEditing(true)} />
            {added && <RecomputeSummary added={added} onDismiss={() => setRefineBase(null)} />}
            {!refining && pending.length > 0 && (
              <RecomputeBar
                pending={pending.length}
                refinementsLeft={map.refinementsLeft}
                busy={submitting}
                onUndo={() => setPending([])}
                onRecompute={() =>
                  void run('/api/self-mapping/refine', { selfMapId: map._id, discarded: pending, locale }, 'refine')
                }
              />
            )}
            <RoleBrowser
              selfMapId={map._id}
              roles={map.roles.filter((r) => !pendingKeys.has(roleKey(r.title)))}
              discarded={map.discarded}
              savedTitles={targets.map((r) => r.title)}
              canSave={targets.length < 5}
              onSave={(title) => void save(title, map._id)}
              onDiscard={(discard) => setPending((prev) => [...prev, discard])}
            />
          </div>
        </>
      )}
    </div>
  );
}

'use client';

import { useEffect, useState } from 'react';
import { m } from 'framer-motion';
import { useLocale, useTranslations } from 'next-intl';
import { useQuery } from 'convex/react';
import { AlertCircle } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { Button } from '@/components/ui/button';
import { formatElapsed } from '@/components/loading';
import { useAiJob, type AiJobStatus } from '@/hooks/use-ai-job';
import { useEntitlements } from '@/hooks/use-entitlements';
import { PLAN_LIMIT_CODE } from '@/lib/api/api-error';
import { cn } from '@/lib/utils';
import { getScoreColors } from '@/lib/constants/design-tokens';
import type { JobFitResponse } from '@/lib/types';

// The verdict's tone by meaning: apply is success, caveats are warning, skip is danger.
const RECOMMENDATION_CLASSES: Record<string, string> = {
  strong_apply: 'text-success',
  apply: 'text-success',
  apply_with_caveats: 'text-warning',
  consider: 'text-warning',
  skip: 'text-destructive',
};

function ScoreRing({ score, size = 64 }: { score: number; size?: number }) {
  const colors = getScoreColors(score);
  const radius = (size - 8) / 2;
  const circumference = 2 * Math.PI * radius;
  const progress = (score / 100) * circumference;

  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={4}
          className="text-muted/30"
        />
        <m.circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="currentColor"
          strokeWidth={4}
          className={colors.text}
          initial={{ strokeDasharray: `0 ${circumference}` }}
          animate={{ strokeDasharray: `${progress} ${circumference}` }}
          transition={{ duration: 0.8, ease: [0.25, 0.4, 0.25, 1] }}
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">
        <span className={cn('text-lg font-bold font-display', colors.text)}>{score}</span>
      </div>
    </div>
  );
}

// These two dimensions compare the posting with the Self Mapping preferences
// (work mode, location, pay), so a missing score is fixed there.
const SELF_MAPPING_DIMENSIONS = new Set(['culture_alignment', 'compensation_fit']);

function DimensionBar({
  dimensionKey,
  label,
  score,
  reasoning,
}: {
  dimensionKey: string;
  label: string;
  score: number;
  reasoning: string;
}) {
  const t = useTranslations('dashboard.jobFit');

  if (score === -1) {
    return (
      <li className="text-sm">
        <p className="font-bold text-foreground">{label}</p>
        <p className="mt-0.5 text-muted-foreground leading-snug">{reasoning || t('noData')}</p>
        {SELF_MAPPING_DIMENSIONS.has(dimensionKey) && (
          <Link
            href="/self-mapping"
            className="inline-flex min-h-11 items-center font-bold text-accent-link md:min-h-0"
          >
            {t('addInSelfMapping')}
          </Link>
        )}
      </li>
    );
  }

  const colors = getScoreColors(score);

  return (
    <li className="text-sm">
      <div className="flex items-center gap-2">
        <span className="w-32 shrink-0 font-bold text-foreground">{label}</span>
        <div
          role="meter"
          aria-label={t('meterLabel', { dimension: label, score })}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={score}
          className="flex-1 h-1.5 bg-muted/40 rounded-full overflow-hidden"
        >
          <m.div
            className={cn('h-full w-full origin-left rounded-full', colors.bg)}
            initial={{ scaleX: 0 }}
            animate={{ scaleX: score / 100 }}
            transition={{ duration: 0.6, ease: [0.25, 0.4, 0.25, 1], delay: 0.2 }}
          />
        </div>
        <span aria-hidden="true" className={cn('w-7 text-right font-normal', colors.text)}>
          {score}
        </span>
      </div>
      {reasoning && <p className="mt-0.5 text-muted-foreground leading-snug">{reasoning}</p>}
    </li>
  );
}

function InsightList({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;

  return (
    <div>
      <p className="mb-1 text-sm font-bold text-foreground">{title}</p>
      <ul className="space-y-1">
        {items.map((item, i) => (
          <li key={i} className="text-sm text-muted-foreground leading-snug">
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

function JobFitProgress({ status, startedAt }: { status: AiJobStatus | null; startedAt: number | undefined }) {
  const t = useTranslations('dashboard.jobFit');
  const tLoading = useTranslations('tools.loading');
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (startedAt === undefined) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [startedAt]);

  return (
    <m.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} role="status" aria-live="polite" className="py-2">
      <p className="text-sm text-foreground mb-2">{t('analyzing')}</p>
      <div className="mb-2 flex items-center justify-between text-xs">
        <span className="text-accent-link">
          {status === 'processing' ? tLoading('status.processing') : tLoading('status.pending')}
        </span>
        {/* Ticks every second: kept out of the live region so screen readers are not interrupted. */}
        {startedAt !== undefined && (
          <span aria-live="off" className="tabular-nums text-muted-foreground">
            {tLoading('elapsed', { time: formatElapsed(now - startedAt) })}
          </span>
        )}
      </div>
      {/* Indeterminate: the job has no measurable progress (ADR 0002). */}
      <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-secondary">
        <div className="h-full w-full animate-pulse rounded-full bg-accent motion-reduce:animate-none" />
      </div>
      <p className="mt-2 text-xs text-muted-foreground">{t('expected')}</p>
    </m.div>
  );
}

type FitError = { kind: 'limit' } | { kind: 'message'; text: string };

/**
 * Message key for a refused start. Route and middleware `error` strings are
 * fixed Spanish, so the copy is picked by code and HTTP status, never shown raw.
 */
function fitErrorKey(status: number, code: unknown) {
  if (code === 'no_cv') return 'noCv';
  if (status === 401) return 'sessionExpired';
  if (status === 404) return 'notFound';
  if (status === 429) return 'rateLimited';
  return 'analyzeError';
}

function FitErrorMessage({ error }: { error: FitError }) {
  const t = useTranslations('dashboard.jobFit');
  if (error.kind === 'limit') {
    return (
      <div className="mt-2 rounded-lg bg-warning/10 px-3 py-2 text-sm text-foreground">
        <p>{t('limitReached')}</p>
        <Link href="/pricing" className="inline-flex min-h-11 items-center font-bold text-accent-link md:min-h-0">
          {t('seePlans')}
        </Link>
      </div>
    );
  }
  return (
    <p role="alert" className="text-sm text-destructive mt-2 flex items-center gap-1">
      <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" /> {error.text}
    </p>
  );
}

interface JobFitSectionProps {
  jobId: Id<'jobApplications'>;
  hasJobDescription: boolean;
  /** `section` sits inside the detail sheet; `card` stands alone on the application page. */
  variant?: 'section' | 'card';
}

const SURFACE_CLASSES = {
  section: 'p-5 border-b border-border',
  card: 'rounded-lg border border-border bg-card p-4 sm:p-5',
} as const;

export function JobFitSection({ jobId, hasJobDescription, variant = 'section' }: JobFitSectionProps) {
  const t = useTranslations('dashboard.jobFit');
  const locale = useLocale();
  const existingResult = useQuery(api.jobFitResults.getByJobApplication, { jobApplicationId: jobId });
  // null = unlimited plan, undefined = still loading: neither shows a count.
  const remaining = useEntitlements()?.remainingByFeature?.jobFit;

  // A fit already running for this application (e.g. the page was reloaded
  // mid-analysis) is resumed instead of offering a second paid run.
  const activeJob = useQuery(api.aiJobs.getLatestActive, { type: 'jobFit', jobApplicationId: jobId });

  const [aiJobId, setAiJobId] = useState<Id<'aiJobs'> | null>(null);
  const [isRequesting, setIsRequesting] = useState(false);
  const [error, setError] = useState<FitError | null>(null);

  // Kept once seen: the active query drops the job when it settles, and the
  // section must still show its result or failure.
  if (!aiJobId && activeJob) setAiJobId(activeJob.jobId);

  const aiJob = useAiJob<JobFitResponse>(aiJobId);
  const headingId = `job-fit-title-${jobId}`;

  // The server persists the fit result when the job completes;
  // getByJobApplication picks it up reactively.
  async function handleAnalyze() {
    if (isRequesting) return;
    setIsRequesting(true);
    setError(null);

    try {
      const res = await fetch('/api/job-fit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jobApplicationId: jobId, locale }),
      });

      if (!res.ok) {
        // A proxy error page is not JSON; fall back to the generic message.
        const body = await res.json().catch(() => ({}));
        // The plan-quota refusal from withEntitlement carries a fixed Spanish
        // `error`, so the copy comes from the locale files instead.
        if (body.code === PLAN_LIMIT_CODE) {
          setError({ kind: 'limit' });
          return;
        }
        setError({ kind: 'message', text: t(fitErrorKey(res.status, body.code)) });
        return;
      }
      const json = await res.json();
      if (!json.success) {
        setError({ kind: 'message', text: t(fitErrorKey(res.status, json.code)) });
        return;
      }

      setAiJobId(json.jobId as Id<'aiJobs'>);
    } catch {
      setError({ kind: 'message', text: t('networkError') });
    } finally {
      setIsRequesting(false);
    }
  }

  // Show existing result from DB or live AI job result
  const raw = existingResult ?? aiJob.data;
  const result: JobFitResponse | undefined =
    raw && Array.isArray(raw.dimensions)
      ? {
          overallScore: raw.overallScore,
          recommendation: raw.recommendation as JobFitResponse['recommendation'],
          recommendationReasoning: raw.recommendationReasoning,
          dimensions: raw.dimensions as JobFitResponse['dimensions'],
          gaps: Array.isArray(raw.gaps) ? raw.gaps : [],
          strengths: Array.isArray(raw.strengths) ? raw.strengths : [],
        }
      : undefined;

  const isLoading = aiJob.isLoading || isRequesting;
  // Until the active-job query answers, a run already in flight is not known yet.
  const resolvingActive = activeJob === undefined;
  // Known before the click (entitlements) or learnt from a 403: either way the
  // analyse buttons give way to the plan message.
  const limitReached = (typeof remaining === 'number' && remaining <= 0) || error?.kind === 'limit';
  const showFailed = aiJob.isFailed && !result;
  const usesLeft =
    typeof remaining === 'number' && remaining > 0 ? (
      <p className="text-xs text-muted-foreground">{t('usesLeft', { count: remaining })}</p>
    ) : null;

  const title = (
    <h2 id={headingId} className="mb-3 text-sm font-bold text-foreground">
      {t('title')}
    </h2>
  );

  if (!hasJobDescription) {
    return (
      <section aria-labelledby={headingId} className={SURFACE_CLASSES[variant]}>
        {title}
        <p className="text-sm text-muted-foreground">{t('needsDescription')}</p>
      </section>
    );
  }

  return (
    <section aria-labelledby={headingId} className={SURFACE_CLASSES[variant]}>
      {title}

      {/* No result yet: CTA with the uses left, or the plan limit */}
      {!result && !isLoading && !aiJob.isFailed && !resolvingActive && (
        <m.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} className="space-y-2">
          {limitReached ? (
            <FitErrorMessage error={{ kind: 'limit' }} />
          ) : (
            <>
              <Button
                variant="outline"
                onClick={() => void handleAnalyze()}
                disabled={isRequesting}
                className="w-full sm:w-auto"
              >
                {t('analyze')}
              </Button>
              {usesLeft}
            </>
          )}
        </m.div>
      )}

      {/* Loading */}
      {isLoading && <JobFitProgress status={aiJob.status} startedAt={aiJob.createdAt} />}

      {/* Failed */}
      {showFailed && (
        <div className="text-center py-4">
          <p className="text-sm text-destructive mb-2">{t('failed')}</p>
          {limitReached ? (
            <FitErrorMessage error={{ kind: 'limit' }} />
          ) : (
            <Button variant="outline" size="sm" onClick={() => void handleAnalyze()} disabled={isRequesting}>
              {t('retry')}
            </Button>
          )}
        </div>
      )}

      {/* Results */}
      {result && (
        <m.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="space-y-4"
        >
          {/* Score + recommendation */}
          <div className="flex items-center gap-4">
            <ScoreRing score={result.overallScore} />
            <div className="flex-1 min-w-0">
              <p
                className={cn(
                  'text-base font-bold',
                  RECOMMENDATION_CLASSES[result.recommendation] ?? 'text-foreground',
                )}
              >
                {t.has(`recommendations.${result.recommendation}`)
                  ? t(`recommendations.${result.recommendation}`)
                  : result.recommendation}
              </p>
              <p className="text-sm text-muted-foreground mt-0.5 leading-relaxed">{result.recommendationReasoning}</p>
            </div>
          </div>

          {/* Dimensions */}
          <ul className="space-y-3">
            {result.dimensions.map((dim) => (
              <DimensionBar
                key={dim.key}
                dimensionKey={dim.key}
                label={t.has(`dimensions.${dim.key}`) ? t(`dimensions.${dim.key}`) : dim.key}
                score={dim.score}
                reasoning={typeof dim.reasoning === 'string' ? dim.reasoning : ''}
              />
            ))}
          </ul>

          {/* Gaps & Strengths */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <InsightList title={t('strengths')} items={result.strengths} />
            <InsightList title={t('gaps')} items={result.gaps} />
          </div>

          {/* Tailor the CV: the step after "apply" is adapting the document to this job */}
          <Button asChild variant="outline" size="sm">
            <Link href={`/resume-builder?jobId=${jobId}`}>{t('tailorCta')}</Link>
          </Button>

          {/* Re-analyze */}
          {limitReached ? (
            <FitErrorMessage error={{ kind: 'limit' }} />
          ) : (
            <div className="flex flex-wrap items-center gap-x-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void handleAnalyze()}
                disabled={isLoading || resolvingActive}
                className="text-muted-foreground"
              >
                {t('reanalyze')}
              </Button>
              {!isLoading && usesLeft}
            </div>
          )}
        </m.div>
      )}

      {error?.kind === 'message' && <FitErrorMessage error={error} />}
    </section>
  );
}

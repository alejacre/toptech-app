'use client';

import type { ReactNode } from 'react';
import { ArrowRight, Check, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { YouTubeFacade } from '@/components/shared/youtube-facade';
import { VSL_POSTER } from '@/components/landing/vsl/vsl-player';
import { SEGMENT_VIDEO_IDS, bodyContext, formatSalaryGap, type DiagnosticCopy } from '@/lib/career-diagnostic/copy';
import {
  FUNNEL_STAGES,
  SECOND_BRAKE_TOOL,
  SEGMENT_TOOL,
  breakStage,
  type CtaPlan,
  type CtaTarget,
  type DiagnosticAnswer,
  type SecondBrake,
  type Segment,
} from '@/lib/career-diagnostic/engine';
import { proPlanHref, withUtm, type DiagnosticOrigin } from '@/lib/career-diagnostic/origin';

interface DiagnosticResultViewProps {
  copy: DiagnosticCopy;
  segment: Segment;
  answers: readonly DiagnosticAnswer[];
  origin: DiagnosticOrigin;
  secondBrake?: SecondBrake;
  salaryGap?: number;
  /** Long form P12, quoted back before the CTA. */
  freeText?: string;
  /** Long form only: route the CTAs by lead temperature. Without it, the Pro CTA first for every segment. */
  routing?: { cta: CtaPlan };
  /** The optional "¿te lo mando por email?" card, right after the video. */
  children?: ReactNode;
}

/**
 * Root cause, the funnel, three actions, the segment video (when set), the
 * optional email card, the long form's second brake and quote, then the CTA.
 * Shown as soon as the last question is answered: nothing waits for an email.
 */
export function DiagnosticResultView({
  copy,
  segment,
  answers,
  origin,
  secondBrake,
  salaryGap,
  freeText,
  routing,
  children,
}: DiagnosticResultViewProps) {
  const content = copy.segments[segment];
  const tool = copy.tools[SEGMENT_TOOL[segment]];
  const videoId = SEGMENT_VIDEO_IDS[segment];
  const brokenIndex = FUNNEL_STAGES.indexOf(breakStage(segment));
  const brakeTool = secondBrake ? copy.tools[SECOND_BRAKE_TOOL[secondBrake]] : undefined;
  // The short form keeps its tool link without campaign parameters.
  const toolHref = routing ? withUtm(tool.href, origin) : tool.href;
  const plan: CtaPlan = routing?.cta ?? { primary: 'pro', secondary: 'tool' };
  // A guest signs up from the pricing page and comes back to the Pro checkout (utm_* kept).
  const ctaHref: Record<CtaTarget, string> = { pro: proPlanHref(origin), tool: toolHref };
  const primaryLabel: Record<CtaTarget, string> = { pro: copy.result.cta, tool: copy.result.toolCta(tool.name) };
  const secondaryLabel = plan.secondary === 'pro' ? copy.result.cta : copy.result.secondary(tool.name);

  return (
    <article className="mx-auto w-full max-w-3xl">
      <h1 className="font-display font-extrabold text-4xl leading-tight tracking-tight text-foreground text-balance md:text-6xl">
        {content.rootCause.charAt(0).toUpperCase() + content.rootCause.slice(1)}
      </h1>
      <p className="mt-5 text-lg font-bold text-foreground md:text-xl">{content.hook}</p>
      <p className="mt-2 text-lg text-muted-foreground md:text-xl">
        {content.body(bodyContext(copy, answers, salaryGap))}
      </p>

      <section aria-labelledby="diagnostic-funnel" className="mt-12">
        <h2 id="diagnostic-funnel" className="font-display font-extrabold text-2xl text-foreground">
          {copy.result.funnelLabel}
        </h2>
        <ol className="mt-3 grid gap-1.5 sm:grid-cols-5 sm:gap-2">
          {FUNNEL_STAGES.map((stage, index) => {
            const state = index < brokenIndex ? 'ok' : index === brokenIndex ? 'broken' : 'next';
            return (
              <li
                key={stage}
                aria-current={state === 'broken' ? 'step' : undefined}
                className={cn(
                  'flex items-center gap-3 rounded-lg border px-3 py-2 sm:block sm:p-3 sm:text-center',
                  state === 'broken' ? 'border-destructive/40 bg-destructive/10' : 'border-border bg-card',
                )}
              >
                <span
                  className={cn(
                    'flex size-7 shrink-0 items-center justify-center rounded-full sm:mx-auto',
                    state === 'ok' && 'bg-success/15 text-success',
                    state === 'broken' && 'bg-destructive text-destructive-foreground',
                    state === 'next' && 'bg-muted text-muted-foreground',
                  )}
                >
                  {state === 'ok' ? <Check className="size-4" /> : state === 'broken' ? <X className="size-4" /> : null}
                </span>
                <p
                  className={cn(
                    'flex-1 text-sm font-bold sm:mt-2',
                    state === 'next' ? 'text-muted-foreground' : 'text-foreground',
                  )}
                >
                  {copy.result.stages[stage]}
                </p>
                {state === 'broken' && <p className="text-2xs font-bold text-destructive">{copy.result.funnelBreak}</p>}
              </li>
            );
          })}
        </ol>
      </section>

      <section aria-labelledby="diagnostic-actions" className="mt-12">
        <h2 id="diagnostic-actions" className="font-display font-extrabold text-2xl text-foreground">
          {copy.result.actionsTitle}
        </h2>
        <ol className="mt-4 list-decimal space-y-3 pl-6 text-foreground marker:font-bold">
          {content.actions.map((action) => (
            <li key={action} className="pl-1">
              {action}
            </li>
          ))}
        </ol>
      </section>

      {videoId && (
        <section aria-label={copy.result.videoTitle} className="mt-12">
          <h2 className="mb-4 font-display font-extrabold text-2xl text-foreground">{copy.result.videoTitle}</h2>
          {/* Nothing from YouTube loads until play (cookie policy); the poster is Laura, local. */}
          <YouTubeFacade
            videoId={videoId}
            title={copy.result.videoTitle}
            playLabel={copy.result.videoPlayLabel}
            poster={VSL_POSTER}
            posterSizes="(max-width: 768px) calc(100vw - 2rem), 768px"
          />
        </section>
      )}

      {children}

      {secondBrake && brakeTool && (
        <section className="mt-12">
          <p className="font-bold leading-snug text-foreground">
            {copy.secondBrakes[secondBrake].text(salaryGap ? formatSalaryGap(salaryGap) : undefined)}
          </p>
          <Link
            href={withUtm(brakeTool.href, origin)}
            className="mt-2 flex min-h-11 items-center text-sm font-bold text-accent-link underline-offset-4 hover:underline"
          >
            {copy.result.secondary(brakeTool.name)}
          </Link>
        </section>
      )}

      {freeText && (
        <p className="mt-10 font-display text-xl font-bold leading-snug text-foreground text-balance md:text-2xl">
          {copy.result.quote(freeText)}
        </p>
      )}

      <section
        aria-labelledby="diagnostic-offer"
        className="mt-12 rounded-lg border border-accent bg-accent/10 p-6 md:p-8"
      >
        <h2 id="diagnostic-offer" className="font-display font-extrabold text-2xl text-foreground md:text-3xl">
          {copy.result.ctaTitle}
        </h2>
        <p className="mt-2 text-muted-foreground">{copy.result.ctaBody}</p>
        <Button size="xl" asChild className="mt-5 h-auto min-h-12 w-full whitespace-normal md:w-auto">
          <Link href={ctaHref[plan.primary]}>
            {primaryLabel[plan.primary]}
            <ArrowRight aria-hidden="true" />
          </Link>
        </Button>
        <Link
          href={ctaHref[plan.secondary]}
          className="mt-3 flex min-h-11 items-center text-sm font-bold text-accent-link underline-offset-4 hover:underline"
        >
          {secondaryLabel}
        </Link>
      </section>
    </article>
  );
}

import { NextRequest, NextResponse } from 'next/server';
import type { ZodType } from 'zod';
import type { AiJobParams } from '@/lib/ai/features/job-params';
import type { AiJobType } from '@/lib/constants/ai-job-types';
import type { ModelTier } from '@/lib/constants/ai-models';
import { resolveModelForUser } from '@/lib/constants/api';
import type { FeatureKey } from '@/lib/constants/plan-limits';
import { isLocale } from '@/i18n/locales';
import type { AuthContext } from './with-auth';
import { checkEntitlement } from './with-entitlement';
import { createValidationErrorResponse, createServerErrorResponse } from './utils';
import { enqueueAiJob } from './enqueue-ai-job';
import type { AiJobPersistContext } from '../../../convex/lib/aiJobPersistContext';
import { api } from '../../../convex/_generated/api';

/** The model tier the job runs on, resolved by the factory from the caller's plan. */
interface AiJobPlan {
  tier: ModelTier;
}

export interface AiJobRouteConfig<TData, TContext extends object> {
  jobType: AiJobType;
  schema: ZodType<TData>;
  /** Reads the request body; JSON by default. A throw is an unparsable request (400). */
  parse?: (request: NextRequest) => Promise<unknown>;
  /**
   * The 400 for a request that does not parse or validate, for routes whose
   * clients read their own error field (`errorKey`, codes). Gets the first
   * schema issue message, none for an unparsable body.
   */
  invalidRequest?: (issueMessage: string | undefined) => Response;
  /** Replaces the schema's (developer-facing, English) issue message in the default 400. */
  validationErrorMessage?: string;
  /**
   * The plan feature that must have a use left, checked after the request
   * validates. `prepaid` passes a request an earlier job already paid for.
   */
  entitlement?: { feature: FeatureKey; prepaid?: (data: TData) => boolean };
  /** A fixed tier: the sub-steps run on the cheap model for everyone and never read the plan. */
  tier?: ModelTier;
  /** 500 copy when preparing or queueing the job fails (AI refusals keep their own 429). */
  jobErrorMessage: string;
  /** Per-route reads (profile, owned rows, uploads). Return a Response to stop. */
  loadContext?: (auth: AuthContext, data: TData) => Promise<TContext | NextResponse | Response>;
  buildJobParams: (data: TData, context: TContext, plan: AiJobPlan) => AiJobParams;
  /** Request fields the feature row needs besides the AI output; `completeJob` inserts it. */
  persistContext?: (data: TData, context: TContext) => AiJobPersistContext;
}

/**
 * Every AI feature route: body -> schema -> plan check -> context -> params ->
 * `enqueueAiJob` -> `{ success: true, jobId }`. One error policy: a body that
 * does not parse or validate is a 400; anything after that is
 * `createServerErrorResponse` in the request's locale. The tier always comes
 * from the caller's plan (or the route's fixed sub-step tier), never from a
 * context the route has to remember to fill.
 *
 * `export const POST = withRateLimit(withAuth(handler));`
 */
export function createAiJobRoute<TData, TContext extends object = Record<never, never>>(
  config: AiJobRouteConfig<TData, TContext>,
): (request: NextRequest, auth: AuthContext) => Promise<Response> {
  const invalid = (message: string | undefined): Response =>
    config.invalidRequest?.(message) ?? createValidationErrorResponse(config.validationErrorMessage ?? message);

  return async function handler(request: NextRequest, auth: AuthContext): Promise<Response> {
    let body: unknown;
    try {
      body = await (config.parse ? config.parse(request) : request.json());
    } catch {
      return invalid(undefined);
    }
    const parsed = config.schema.safeParse(body);
    if (!parsed.success) return invalid(parsed.error.issues[0]?.message);
    const data = parsed.data;

    let plan: AiJobPlan;
    let caller = auth;
    if (config.tier) {
      plan = { tier: config.tier };
    } else if (config.entitlement) {
      const checked = await checkEntitlement(auth, config.entitlement.feature, {
        prepaid: config.entitlement.prepaid?.(data),
      });
      if (!checked.ok) return checked.response;
      caller = { ...auth, entitlements: checked.entitlements };
      plan = { tier: resolveModelForUser(checked.entitlements).tier };
    } else {
      // A plan that cannot be read runs the free tier, as before the job existed.
      const entitlements =
        auth.entitlements ?? (await auth.convex.query(api.billing.getMyEntitlements, {}).catch(() => null));
      caller = { ...auth, entitlements };
      plan = { tier: resolveModelForUser(entitlements).tier };
    }

    const locale = (data as { locale?: unknown }).locale;
    try {
      const loaded = config.loadContext ? await config.loadContext(caller, data) : ({} as TContext);
      if (loaded instanceof Response) return loaded;
      const params = config.buildJobParams(data, loaded, plan);
      const jobId = await enqueueAiJob(caller.convex, {
        type: config.jobType,
        params,
        tier: plan.tier,
        persistContext: config.persistContext?.(data, loaded),
      });
      return NextResponse.json({ success: true, jobId });
    } catch (error) {
      return createServerErrorResponse(error, config.jobErrorMessage, isLocale(locale) ? locale : undefined);
    }
  };
}

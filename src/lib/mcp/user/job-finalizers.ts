import { z } from 'zod';
import type { CallToolResult, McpServer } from '@modelcontextprotocol/server';
import type { ConvexHttpClient } from 'convex/browser';
import type { FunctionReturnType } from 'convex/server';
import type { FeatureKey } from '@/lib/constants/plan-limits';
import { featureForJobType } from '@/lib/constants/ai-job-types';
import { callInternalMutation, callInternalQuery } from '@/lib/oauth/server';
import { errorResult, jsonResult, runTool } from '../tool-helpers';
import type { McpPrincipalContext } from '../principal';
import { api, internal } from '../../../../convex/_generated/api';
import type { Id } from '../../../../convex/_generated/dataModel';

/**
 * Long-running user-MCP tools enqueue an `aiJobs` row with an `mcpContext`
 * (what the tool knew when it started) and hand back a jobId; a polling tool
 * finishes the job the way the web does. Each feature module declares its job
 * types here as data (`JobFinalizer`), and the two polling tools
 * (`get_ai_job_result` for quota-bearing jobs, `get_job_search_ai_result` for
 * the free job-search ones) dispatch on `job.type` through one registry, with
 * one error policy.
 */

export type McpJob = NonNullable<FunctionReturnType<typeof internal.aiJobs.getMcpJob>>;

export type JobPollTool = 'get_ai_job_result' | 'get_job_search_ai_result';

interface FinishEnv {
  client: ConvexHttpClient;
  jobId: string;
  typedJobId: Id<'aiJobs'>;
  userId: Id<'users'>;
}

export interface JobFinalizer<C extends { feature: string } = { feature: string }> {
  /** The `aiJobs.type` this finalizer owns; equals `mcpContext.feature`. */
  jobType: C['feature'];
  /** The polling tool that finishes it. */
  poll: JobPollTool;
  /** The tools whose jobId it finishes (listed in the polling tool's description). */
  startedBy: readonly string[];
  /**
   * Funnel feature its started/completed/error events count under: the feature
   * the job type belongs to (`featureForJobType`), whether or not it bills.
   */
  feature?: FeatureKey;
  /** The `mcpContext` stored when the job was enqueued. */
  contextSchema: z.ZodType<C>;
  /** Turn a job that is no longer pending/processing into the tool's answer. */
  finish(job: McpJob, context: C, env: FinishEnv): Promise<CallToolResult>;
}

export class JobFinalizerRegistry {
  private readonly byType = new Map<string, JobFinalizer>();

  register<C extends { feature: string }>(finalizer: JobFinalizer<C>): this {
    if (this.byType.has(finalizer.jobType)) throw new Error(`Duplicate job finalizer: ${finalizer.jobType}`);
    this.byType.set(finalizer.jobType, finalizer as unknown as JobFinalizer);
    return this;
  }

  get(jobType: string): JobFinalizer | undefined {
    return this.byType.get(jobType);
  }

  /** The funnel feature of a job type (enqueue tracks `started` under it). */
  featureOf(jobType: string): FeatureKey | undefined {
    return this.byType.get(jobType)?.feature;
  }

  /** The tools whose jobs `poll` finishes, in registration order. */
  startersFor(poll: JobPollTool): string[] {
    return [...this.byType.values()].filter((f) => f.poll === poll).flatMap((f) => [...f.startedBy]);
  }
}

function parseContext(text: string, schema: z.ZodType): { ok: true; value: { feature: string } } | { ok: false } {
  try {
    const parsed = schema.safeParse(JSON.parse(text));
    return parsed.success ? { ok: true, value: parsed.data as { feature: string } } : { ok: false };
  } catch {
    return { ok: false };
  }
}

const OTHER_POLL_TOOL: Record<JobPollTool, string> = {
  get_ai_job_result: 'This job is an onboarding or job extraction job; use get_job_search_ai_result.',
  get_job_search_ai_result: 'This job is not an onboarding or job extraction job; use get_ai_job_result.',
};

/**
 * Register one polling tool. The shared part is everything a job of any type
 * goes through: owner-scoped lookup, the finalizer for its type, the stored
 * context, and the pending answer; the finalizer does the rest.
 */
export function registerJobPollTool(
  server: McpServer,
  principal: McpPrincipalContext,
  registry: JobFinalizerRegistry,
  poll: JobPollTool,
  config: { title: string; description: string; jobId: z.ZodString },
): void {
  server.registerTool(
    poll,
    {
      title: config.title,
      description: config.description,
      inputSchema: { jobId: config.jobId },
      annotations: { readOnlyHint: false, idempotentHint: true },
    },
    ({ jobId }: { jobId: string }) =>
      runTool(async () => {
        const userId = principal.userId() as Id<'users'>;
        const typedJobId = jobId as Id<'aiJobs'>;
        const job = await callInternalQuery(internal.aiJobs.getMcpJob, { jobId: typedJobId, userId });
        if (!job) return errorResult('AI job not found.');

        const finalizer = registry.get(job.type);
        if (finalizer && finalizer.poll !== poll) return errorResult(OTHER_POLL_TOOL[poll]);
        const context = finalizer && parseContext(job.mcpContext, finalizer.contextSchema);
        if (!finalizer || !context?.ok || context.value.feature !== job.type) {
          return errorResult('AI job context does not match its feature.');
        }

        if (job.status === 'pending' || job.status === 'processing') {
          return jsonResult({ jobId, status: job.status, pollAfterSeconds: 5 });
        }
        return finalizer.finish(job, context.value, { client: principal.userClient(), jobId, typedJobId, userId });
      }),
  );
}

/** Record funnel lifecycle without making analytics availability block the tool. */
export async function trackFeatureEvent(
  client: ConvexHttpClient,
  feature: FeatureKey,
  event: 'started' | 'completed' | 'error',
): Promise<void> {
  await client.mutation(api.featureEvents.track, { feature, event, source: 'mcp' }).catch(() => {});
}

/** Recursively drop null/undefined values so a strict Convex `v.optional(...)`
 * save never sees a `null` (which it rejects as "Server Error" in prod). */
function stripNullish<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => stripNullish(v)) as unknown as T;
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === null || v === undefined) continue;
      out[k] = stripNullish(v);
    }
    return out as T;
  }
  return value;
}

/**
 * The feature row a finished job saved: `completeJob` stamps `resultId` when it
 * inserts the row; `mcpResultId` is the hand-off stamp, the only one on a row
 * the MCP itself saved (legacy Resume Builder, Mi CV documents, onboarding).
 */
export function savedResultIdOf(job: Pick<McpJob, 'mcpResultId' | 'resultId'>): string | undefined {
  return job.mcpResultId ?? job.resultId;
}

/** What a quota-bearing job hands back on completion: the durable id and the tool's payload. */
interface JobCompletion {
  resultId: string | undefined;
  response: Record<string, unknown>;
}

/**
 * A `get_ai_job_result` finalizer with the lifecycle every quota-bearing job
 * shares: a failed job is closed once and counted as an error; a completed one
 * needs a result and a model, gets its feature result from `complete`, and is
 * closed (finalizeMcpJob, which only the first poll wins) with that id. The
 * first finalizer also records the funnel event, so repeated polls count once.
 */
export type CompleteJob<C> = (
  job: McpJob,
  context: C,
  result: Record<string, unknown>,
  env: FinishEnv,
) => Promise<JobCompletion | CallToolResult>;

export function billedJobFinalizer<C extends { feature: string }>(spec: {
  jobType: C['feature'];
  startedBy: readonly string[];
  contextSchema: z.ZodType<C>;
  complete: CompleteJob<C>;
}): JobFinalizer<C> {
  const feature = featureForJobType(spec.jobType);
  if (!feature) throw new Error(`Job type ${spec.jobType} belongs to no feature`);
  return {
    jobType: spec.jobType,
    poll: 'get_ai_job_result',
    startedBy: spec.startedBy,
    feature,
    contextSchema: spec.contextSchema,
    async finish(job, context, env) {
      if (job.status === 'failed') {
        const first = await callInternalMutation(internal.aiJobs.finalizeMcpJob, {
          jobId: env.typedJobId,
          userId: env.userId,
        });
        if (first) await trackFeatureEvent(env.client, feature, 'error');
        return errorResult(`AI job failed: ${job.error ?? 'Unknown error'}`);
      }
      if (!job.result || !job.modelUsed) return errorResult('AI job completed without a usable result.');

      const completion = await spec.complete(job, context, stripNullish(job.result as Record<string, unknown>), env);
      if ('content' in completion) return completion;

      const first = await callInternalMutation(internal.aiJobs.finalizeMcpJob, {
        jobId: env.typedJobId,
        userId: env.userId,
        resultId: completion.resultId,
      });
      if (first) await trackFeatureEvent(env.client, feature, 'completed');
      return jsonResult({ jobId: env.jobId, status: 'completed', ...completion.response });
    },
  };
}

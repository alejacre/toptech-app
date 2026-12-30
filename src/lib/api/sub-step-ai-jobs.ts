import type { ConvexHttpClient } from 'convex/browser';
import type { z } from 'zod';
import { buildExtractJobParams } from '@/lib/ai/features/extract-job';
import { buildOnboardingFollowUpJobParams, buildOnboardingProfileJobParams } from '@/lib/ai/features/onboarding/params';
import type { onboardingFollowUpSchema, onboardingProfileSchema } from '@/lib/validations/onboarding';
import { enqueueAiJob, type PreparedAiJob } from './enqueue-ai-job';
import type { Id } from '../../../convex/_generated/dataModel';

/**
 * The no-quota sub-step AI jobs (onboarding follow-ups, onboarding profile,
 * job posting extraction): each `prepare*` is the job its web route queues,
 * and each `create*` queues it on the cheap tier for everyone, for the user MCP.
 *
 * Every caller applies the route's rate limit first: these jobs spend no plan
 * quota, so that budget is their only ceiling.
 */

/**
 * The web route of each sub-step. A path is also the name of its per-user
 * rate-limit bucket (`withUserRateLimit`), and the user MCP tool doing the same
 * work spends that bucket, so both name the route through this map.
 */
export const SUB_STEP_ROUTES = {
  onboardingFollowUp: '/api/onboarding/follow-up',
  onboardingProfile: '/api/onboarding/profile',
  extractJob: '/api/extract-job',
} as const;

export type SubStepRoute = (typeof SUB_STEP_ROUTES)[keyof typeof SUB_STEP_ROUTES];

/** Every sub-step runs on the cheap tier, whatever the plan. */
export const SUB_STEP_TIER = 'haiku';

export function prepareOnboardingFollowUp(input: z.infer<typeof onboardingFollowUpSchema>): PreparedAiJob {
  return { params: buildOnboardingFollowUpJobParams({ initialResponse: input.initialResponse, locale: input.locale }) };
}

export function prepareOnboardingProfile(input: z.infer<typeof onboardingProfileSchema>): PreparedAiJob {
  return {
    params: buildOnboardingProfileJobParams({ responses: input.responses, mode: input.mode, locale: input.locale }),
  };
}

export function prepareExtractJob(content: string): PreparedAiJob {
  return { params: buildExtractJobParams({ content }) };
}

export function createOnboardingFollowUpJob(
  convex: ConvexHttpClient,
  input: z.infer<typeof onboardingFollowUpSchema>,
  mcpContext?: string,
): Promise<Id<'aiJobs'>> {
  return enqueueAiJob(convex, {
    type: 'onboardingFollowUp',
    tier: SUB_STEP_TIER,
    mcpContext,
    ...prepareOnboardingFollowUp(input),
  });
}

export function createOnboardingProfileJob(
  convex: ConvexHttpClient,
  input: z.infer<typeof onboardingProfileSchema>,
  mcpContext?: string,
): Promise<Id<'aiJobs'>> {
  return enqueueAiJob(convex, {
    type: 'onboardingProfile',
    tier: SUB_STEP_TIER,
    mcpContext,
    ...prepareOnboardingProfile(input),
  });
}

export function createExtractJob(
  convex: ConvexHttpClient,
  content: string,
  mcpContext?: string,
): Promise<Id<'aiJobs'>> {
  return enqueueAiJob(convex, { type: 'extractJob', tier: SUB_STEP_TIER, mcpContext, ...prepareExtractJob(content) });
}

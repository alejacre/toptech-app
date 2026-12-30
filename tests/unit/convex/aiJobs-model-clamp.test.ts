// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { api } from '../../../convex/_generated/api';
import type { Id } from '../../../convex/_generated/dataModel';
import { MODEL_REGISTRY, MODELS_BY_TIER } from '../../../src/lib/constants/ai-models';
import { makeConvexTest } from '../_convex-test-setup';

/**
 * `aiJobs.create` is a public mutation that takes a model id from the client, so
 * the model a job runs on has to be re-derived from the caller's entitlements. It
 * had no test at all, which is why this file exists: the clamp is the only thing
 * standing between a forged argument and a premium model billed against a free
 * quota slot, and its failure mode in the other direction (silently downgrading
 * paying users) looks like a cost saving rather than a bug.
 */

const BRIDGE_SECRET = 'clamp-test-bridge';
const CHEAP = MODELS_BY_TIER.haiku;
const PREMIUM = MODELS_BY_TIER.sonnet;

/** A premium model that is not the canonical one, i.e. what breaks an equality test. */
const SECOND_PREMIUM = Object.entries(MODEL_REGISTRY).find(
  ([id, spec]) => spec.tier === 'sonnet' && id !== PREMIUM,
)?.[0];

const jobArgs = {
  bridgeSecret: BRIDGE_SECRET,
  type: 'cvRoast',
  systemPrompt: 'system',
  userMessage: 'payload',
  toolDefinition: '{"name":"submit","input_schema":{"type":"object"}}',
  toolChoiceType: 'tool',
  toolChoiceName: 'submit',
  maxTokens: 4096,
  temperature: 0,
};

async function seed(premium: boolean) {
  const t = makeConvexTest();
  const userId = await t.run(async (ctx) => {
    const id = await ctx.db.insert('users', { email: `clamp-${premium}@example.com` } as never);
    if (premium) {
      await ctx.db.insert('billingSubscriptions', {
        userId: id,
        planCode: 'pro_monthly_4900',
        status: 'active',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      } as never);
    }
    return id as Id<'users'>;
  });
  return { t, asUser: t.withIdentity({ subject: userId as string }), userId };
}

async function modelOf(
  seeded: Awaited<ReturnType<typeof seed>>,
  args: Record<string, unknown>,
): Promise<{ model: string; fallbackModel?: string }> {
  const jobId = await seeded.asUser.mutation(api.aiJobs.create, { ...jobArgs, ...args } as never);
  const job = await seeded.t.run(async (ctx) => ctx.db.get(jobId as Id<'aiJobs'>));
  return { model: job!.model, fallbackModel: job!.fallbackModel };
}

describe('aiJobs.create model clamp', () => {
  beforeEach(() => {
    process.env.STRIPE_WEBHOOK_BRIDGE_SECRET = BRIDGE_SECRET;
  });

  afterEach(() => {
    delete process.env.STRIPE_WEBHOOK_BRIDGE_SECRET;
  });

  it('gives a premium user the premium model they asked for', async () => {
    // The case that matters most and is easiest to break while hardening the
    // other direction: paying users must actually get what they pay for.
    expect((await modelOf(await seed(true), { model: PREMIUM })).model).toBe(PREMIUM);
  });

  it('clamps a free user asking for the premium model down to the cheap one', async () => {
    expect((await modelOf(await seed(false), { model: PREMIUM })).model).toBe(CHEAP);
  });

  it('keeps a cheap request cheap for a premium user', async () => {
    // extract-job and the onboarding steps deliberately ask for the cheap model.
    // Upgrading them for premium users would silently multiply their cost.
    expect((await modelOf(await seed(true), { model: CHEAP })).model).toBe(CHEAP);
  });

  it('clamps an unrecognised model string to the cheap tier, even for a premium user', async () => {
    expect((await modelOf(await seed(true), { model: 'claude-opus-9-ultra' })).model).toBe(CHEAP);
    expect((await modelOf(await seed(true), { model: '' })).model).toBe(CHEAP);
  });

  it('resolves by tier, so a second premium id still resolves premium', async () => {
    // This is the regression an equality test against one premium id cannot
    // catch: with `requested === MODELS_BY_TIER.sonnet`, every premium request
    // naming any other premium model is downgraded to the cheap tier.
    expect(SECOND_PREMIUM).toBeDefined();
    expect((await modelOf(await seed(true), { model: SECOND_PREMIUM! })).model).toBe(PREMIUM);
  });

  it('clamps a second premium id down for a free user as well', async () => {
    expect((await modelOf(await seed(false), { model: SECOND_PREMIUM! })).model).toBe(CHEAP);
  });

  it('stores no fallback model, whatever the caller sends', async () => {
    // No job runs a second model; the arg stays accepted so an old caller is not refused.
    const job = await modelOf(await seed(true), { model: PREMIUM, fallbackModel: PREMIUM });
    expect(job).toEqual({ model: PREMIUM, fallbackModel: undefined });
  });

  it('never returns a model outside the registry', async () => {
    const { model } = await modelOf(await seed(true), { model: 'something-made-up' });
    expect(Object.keys(MODEL_REGISTRY)).toContain(model);
  });
});

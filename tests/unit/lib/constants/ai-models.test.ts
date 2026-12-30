// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  MODELS_BY_TIER,
  MODEL_REGISTRY,
  modelForTier,
  reasoningEffortForModel,
  specForModel,
  supportsSamplingParams,
  tierForModel,
} from '@/lib/constants/ai-models';

describe('ai-models', () => {
  it('runs the paid tier at the low effort measured in ADR 0014 and sends no effort elsewhere', () => {
    expect(MODELS_BY_TIER.sonnet).toBe('gpt-6.2-sol');
    expect(reasoningEffortForModel(MODELS_BY_TIER.sonnet)).toBe('low');
    expect(reasoningEffortForModel(MODELS_BY_TIER.haiku)).toBeUndefined();
    // The previous paid model stays a recognised paid id, at its own default effort.
    expect(tierForModel('gpt-5.6-terra')).toBe('sonnet');
    expect(reasoningEffortForModel('gpt-5.6-terra')).toBeUndefined();
    expect(reasoningEffortForModel('made-up')).toBeUndefined();
  });

  it('maps each tier to a model the registry knows', () => {
    for (const [tier, model] of Object.entries(MODELS_BY_TIER)) {
      expect(specForModel(model), `${tier} points at an unregistered model`).toBeDefined();
      expect(specForModel(model)!.tier).toBe(tier);
    }
  });

  it('modelForTier defaults to the low tier for null and undefined', () => {
    expect(modelForTier(null)).toBe(MODELS_BY_TIER.haiku);
    expect(modelForTier(undefined)).toBe(MODELS_BY_TIER.haiku);
    expect(modelForTier('sonnet')).toBe(MODELS_BY_TIER.sonnet);
  });

  it('resolves an unknown model to the low tier, never a paid one', () => {
    // The clamp in aiJobs.create leans on this: a forged or retired model string
    // must cost the user less than they are entitled to, never more.
    expect(tierForModel('claude-opus-9-ultra')).toBe('haiku');
    expect(tierForModel('')).toBe('haiku');
    expect(tierForModel(MODELS_BY_TIER.sonnet)).toBe('sonnet');
  });

  it('keeps the previous free model as a recognised free-tier id', () => {
    // Jobs created before the switch to gpt-6-luna, and stale clients, still send
    // gpt-5.6-luna; it must keep its own pricing rather than hit the unknown-id path.
    expect(MODELS_BY_TIER.haiku).not.toBe('gpt-5.6-luna');
    expect(specForModel('gpt-5.6-luna')).toMatchObject({ tier: 'haiku', pricing: { input: 0.2, output: 1.2 } });
  });

  it('recognises more than one model per tier', () => {
    // A registry with a single id per tier lets an equality check masquerade as a
    // tier check, which downgrades every premium request once a second id lands.
    const premium = Object.values(MODEL_REGISTRY).filter((spec) => spec.tier === 'sonnet');
    expect(premium.length).toBeGreaterThan(1);
  });

  it('omits sampling params unless the model is known to accept them', () => {
    // Sending temperature to a reasoning model is a 400; omitting it always works,
    // so an unknown or retired id must default to omitting.
    // Every registered model today is a reasoning model, so none accepts them.
    for (const id of Object.keys(MODEL_REGISTRY)) expect(supportsSamplingParams(id)).toBe(false);
    // Retired ids must not resurrect the parameter either.
    expect(supportsSamplingParams('claude-haiku-4-5-20251001')).toBe(false);
    expect(supportsSamplingParams('made-up')).toBe(false);
  });

  it('prices every registered model', () => {
    for (const [id, spec] of Object.entries(MODEL_REGISTRY)) {
      expect(spec.pricing.input, `${id} input price`).toBeGreaterThan(0);
      expect(spec.pricing.output, `${id} output price`).toBeGreaterThan(spec.pricing.input);
    }
  });
});

import { describe, expect, it } from 'vitest';
import { AI_CONFIG, RATE_LIMITS, resolveModelForUser } from '@/lib/constants/api';
import { MODELS_BY_TIER } from '@/lib/constants/ai-models';

/**
 * These are guardrails, not value-checks. We don't assert specific model names
 * or token counts (those change); we assert invariants that must hold for the
 * system to behave sanely.
 */
describe('AI_CONFIG guardrails', () => {
  it('every feature has a positive output budget', () => {
    for (const [feature, cfg] of Object.entries(AI_CONFIG)) {
      expect(cfg.maxTokens, `${feature}.maxTokens`).toBeGreaterThan(0);
    }
  });
});

describe('RATE_LIMITS guardrails', () => {
  it('default limit is finite, positive, and over a positive window', () => {
    expect(RATE_LIMITS.default.windowMs).toBeGreaterThan(0);
    expect(RATE_LIMITS.default.maxRequests).toBeGreaterThan(0);
    expect(Number.isFinite(RATE_LIMITS.default.maxRequests)).toBe(true);
  });
});

describe('resolveModelForUser', () => {
  it('maps sonnet tier to the sonnet model', () => {
    const result = resolveModelForUser({ modelTier: 'sonnet' });
    expect(result.model).toBe(MODELS_BY_TIER.sonnet);
    expect(result.tier).toBe('sonnet');
  });

  it('maps haiku tier to the haiku model', () => {
    const result = resolveModelForUser({ modelTier: 'haiku' });
    expect(result.model).toBe(MODELS_BY_TIER.haiku);
    expect(result.tier).toBe('haiku');
  });

  it('defaults to haiku when entitlements are null or undefined', () => {
    expect(resolveModelForUser(null).tier).toBe('haiku');
    expect(resolveModelForUser(undefined).tier).toBe('haiku');
    expect(resolveModelForUser(null).model).toBe(MODELS_BY_TIER.haiku);
  });
});

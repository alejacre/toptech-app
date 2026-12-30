/**
 * Canonical model registry, keyed by model id.
 *
 * Single source of truth shared across the client/server boundary AND the Convex
 * backend (imported directly by `convex/`), so the model a user is
 * allowed to run is re-derived server-side in `aiJobs.create` and cannot be
 * forged by a client passing an arbitrary model string.
 *
 * Keyed by id, not by tier, because the security property needs the reverse
 * lookup: given whatever string arrived, which tier does it belong to. A map
 * that only goes tier to id forces an equality test against one id per tier,
 * which silently downgrades every premium request the moment a second premium
 * id exists.
 *
 * This module MUST stay import-free so it is safe to bundle into Convex.
 */

/**
 * Billing tiers. These two names are wire contract: they appear in a Convex
 * return validator that the Next.js MCP route consumes, and the two deploy
 * separately, so renaming them needs three deploys with a window where an old
 * client sees an unknown tier. They are opaque identifiers, not model names —
 * the user-facing strings are already neutral ("Basic"/"Advanced" AI model).
 */
export type ModelTier = 'haiku' | 'sonnet';

/** OpenAI `reasoning.effort` values the registry may pin. */
export type ReasoningEffort = 'none' | 'low' | 'medium' | 'high';

export interface ModelSpec {
  tier: ModelTier;
  /** USD per million tokens, for cost reporting. */
  pricing: { input: number; output: number };
  /**
   * Whether the model accepts `temperature`, `top_p` and `top_k`. Reasoning
   * models reject them with a 400, so the parameter must be omitted entirely
   * rather than sent with a default.
   */
  acceptsSamplingParams: boolean;
  /**
   * The `reasoning.effort` to send, when the measured setting differs from the
   * model's default. Absent means none is sent and the model runs its default.
   */
  reasoningEffort?: ReasoningEffort;
}

export const MODEL_REGISTRY = {
  'gpt-6-luna': {
    tier: 'haiku',
    pricing: { input: 0.1, output: 0.5 },
    acceptsSamplingParams: false,
  },
  // The previous free model, kept as a recognised low-tier id so a job created
  // before the switch, or a stale client still sending it, keeps its tier and
  // pricing instead of falling through to the unknown-id path.
  'gpt-5.6-luna': {
    tier: 'haiku',
    pricing: { input: 0.2, output: 1.2 },
    acceptsSamplingParams: false,
  },
  // The paid model since ADR 0014. Low effort, not the default: it beat
  // gpt-5.6-terra on both blind judges at about 37% less per call and kept every
  // synchronous MCP case under 35 s p95, where the default effort reached 58 s.
  'gpt-6.2-sol': {
    tier: 'sonnet',
    pricing: { input: 2, output: 10 },
    acceptsSamplingParams: false,
    reasoningEffort: 'low',
  },
  // The previous paid model, kept as a recognised paid-tier id so a job created
  // before the switch, or a stale client still sending it, keeps its tier.
  'gpt-5.6-terra': {
    tier: 'sonnet',
    pricing: { input: 2, output: 12 },
    acceptsSamplingParams: false,
  },
  // A measured premium id that no tier runs. More than one premium entry is what
  // keeps the tier clamp honest rather than an equality check in disguise.
  'gpt-5.6-sol': {
    tier: 'sonnet',
    pricing: { input: 4, output: 20 },
    acceptsSamplingParams: false,
  },
} as const satisfies Record<string, ModelSpec>;

export type KnownModel = keyof typeof MODEL_REGISTRY;

/**
 * The model each tier runs. Both tiers on OpenAI, with no Anthropic fallback.
 * See docs/decisions/0006-openai-model-tiers.md for the measurements,
 * docs/decisions/0008-gpt-6-luna-free-tier.md for the free-tier move to gpt-6-luna,
 * and docs/decisions/0014-gpt-6-2-sol-paid-tier.md for the paid-tier move to gpt-6.2-sol.
 */
export const MODELS_BY_TIER = {
  haiku: 'gpt-6-luna',
  sonnet: 'gpt-6.2-sol',
} as const satisfies Record<ModelTier, KnownModel>;

/**
 * The models the server runs on its own account, whatever the user's plan: the
 * assistant and the live voice coach. Fixed here so a caller cannot pick the
 * price the spend ledger records (`aiSpend.recordServerUsage`).
 */
export const ASSISTANT_MODEL = MODELS_BY_TIER.haiku;
/** The fast tier: a live-coach tip must appear within a few seconds of the answer. */
export const VOICE_COACH_MODEL = MODELS_BY_TIER.haiku;

/** Resolve the canonical model id for a billing tier (defaults to the low tier). */
export function modelForTier(tier: ModelTier | null | undefined): string {
  return MODELS_BY_TIER[tier === 'sonnet' ? 'sonnet' : 'haiku'];
}

export function specForModel(model: string): ModelSpec | undefined {
  return (MODEL_REGISTRY as Record<string, ModelSpec>)[model];
}

/**
 * The tier a model belongs to. An unrecognised id resolves to the lowest tier,
 * so a forged or stale model string can only ever cost the user less than they
 * are entitled to, never more.
 */
export function tierForModel(model: string): ModelTier {
  return specForModel(model)?.tier ?? 'haiku';
}

/**
 * An unrecognised or retired id gets no sampling parameters. Omitting
 * `temperature` is always accepted; sending it to a model that rejects it is a
 * 400, so the safe default is to leave it out.
 */
export function supportsSamplingParams(model: string): boolean {
  return specForModel(model)?.acceptsSamplingParams ?? false;
}

/**
 * The reasoning effort to send for a model, or undefined to send none. An
 * unrecognised id gets none: the model's default is always an accepted value.
 */
export function reasoningEffortForModel(model: string): ReasoningEffort | undefined {
  return specForModel(model)?.reasoningEffort;
}

/**
 * Estimated USD cost of one call, from the registry's per-million prices.
 *
 * An unrecognised id is priced at the dearest registry rate rather than zero, so a
 * retired or mistyped model can only overstate spend, never hide it.
 */
export function estimateCostUsd(model: string, inputTokens: number, outputTokens: number): number {
  const pricing = specForModel(model)?.pricing ?? dearestPricing();
  return (inputTokens * pricing.input + outputTokens * pricing.output) / 1_000_000;
}

function dearestPricing(): ModelSpec['pricing'] {
  const specs = Object.values(MODEL_REGISTRY as Record<string, ModelSpec>);
  return {
    input: Math.max(...specs.map((spec) => spec.pricing.input)),
    output: Math.max(...specs.map((spec) => spec.pricing.output)),
  };
}

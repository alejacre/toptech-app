/**
 * One scored call. Shared by the runner that writes these rows and the
 * aggregator that reports them, so a column can never mean one thing in the
 * sweep and another in the write-up.
 */
export interface Row {
  feature: string;
  caseName: string;
  locale: string;
  model: string;
  rep: number;
  /** Transport/quota/overload error: not the model's fault, excluded from quality rates. */
  apiError: boolean;
  /**
   * The model emitted the tool call as pseudo-XML instead of JSON. Production
   * detects this and re-rolls, so it is a retry cost like truncation and not a
   * quality score: scoring the wreckage would report shape and semantic
   * failures production never shows a user.
   */
  corruptToolInput: boolean;
  toolPayload: boolean;
  hasImages: boolean;
  truncated: boolean;
  /** undefined when the feature has no save-shape to check against. */
  shapeValid?: boolean;
  shapeErrors: string[];
  /** undefined when the feature has no semantic gate. */
  gatePassed?: boolean;
  semanticPassed?: boolean;
  failure?: string;
  rawViolations: string[];
  inputTokens: number;
  outputTokens: number;
  ms: number;
  usd: number;
  /** Free label for a prompt variant (e.g. `old`/`new`), so a prompt A/B can be blinded later. */
  variant?: string;
  /** Raw tool payload, kept only with `--save-output` for the LLM judge. */
  output?: Record<string, unknown> | null;
  /** What Convex would receive after the production transform. */
  prepared?: Record<string, unknown> | null;
}

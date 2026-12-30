/**
 * The shape of a tool definition as the API routes serialize it onto a job row.
 *
 * Deliberately not a vendor type. It stays in Anthropic's wire spelling
 * (`input_schema`, `strict`) because that is what stored `aiJobs` rows already
 * hold and rows outlive a provider change; `executeAiCall` translates it once
 * into the neutral `ToolSpec` its adapters take.
 *
 * `strict` asks for grammar-constrained sampling where the vendor supports it. It
 * is honoured on Anthropic and ignored on OpenAI, whose equivalent requires every
 * property to be required — which CV Roast, with four optional properties, cannot
 * satisfy. See `convex/lib/providers/types.ts`.
 */
export interface ToolDefinition {
  name: string;
  description: string;
  input_schema: {
    type: 'object';
    properties?: Record<string, unknown>;
    required?: string[];
    additionalProperties?: boolean;
    [key: string]: unknown;
  };
  strict?: boolean;
}

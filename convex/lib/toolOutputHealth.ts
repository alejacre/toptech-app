/**
 * Detect a malformed `tool_use.input` where the model emitted the tool call in
 * pseudo-XML tool-call syntax (`<parameter name="...">value`) instead of native
 * JSON.
 *
 * Observed intermittently on claude-sonnet-5 with large, deeply-nested tool
 * schemas (e.g. the LinkedIn tool): scalar top-level fields survive, but every
 * nested object/array arrives as a string beginning with the XML marker, and
 * some sub-fields leak up as extra top-level keys. The data is present but
 * scrambled beyond safe reconstruction, so callers detect and retry rather than
 * parse the wreckage. A clean re-roll almost always returns proper JSON.
 *
 * The product now runs on OpenAI, whose function-call arguments are JSON, so
 * the job pipeline no longer checks for it; the model A/B harness
 * (`scripts/model-ab/run.ts`) still counts it per call.
 */
const XML_TOOL_MARKER = '<parameter name=';

export function hasCorruptToolInput(input: unknown): boolean {
  const scan = (v: unknown, depth: number): boolean => {
    if (typeof v === 'string') return v.includes(XML_TOOL_MARKER);
    if (depth <= 0 || v === null || typeof v !== 'object') return false;
    const values = Array.isArray(v) ? v : Object.values(v as Record<string, unknown>);
    return values.some((x) => scan(x, depth - 1));
  };
  return scan(input, 3);
}

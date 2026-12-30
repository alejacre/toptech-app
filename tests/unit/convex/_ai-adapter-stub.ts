import { vi } from 'vitest';
import type { ProviderAdapter, ProviderRequest, ProviderResponse } from '../../../convex/lib/providers/types';

/**
 * A recording provider adapter for the tests of `executeAiCall`.
 *
 * The retry budget, the truncation re-ask, the correction loop and the save-shape
 * gate are all provider-independent, so their tests assert on the neutral
 * `ProviderRequest` the seam produces. Mocking a vendor SDK instead would pin
 * every one of those tests to whichever vendor currently serves the tier, and
 * would have to be rewritten on the next provider change. Vendor wire formats are
 * covered separately, at the adapter, in aiJob-provider-seam.test.ts.
 */

export type Scripted = ProviderResponse | Error;

export interface Recorder {
  adapter: ProviderAdapter;
  /** Every request the seam produced, in order. */
  requests: ProviderRequest[];
  calls: () => number;
}

/** A successful reply carrying a tool payload. */
export function reply(toolInput: Record<string, unknown>): ProviderResponse {
  return { toolInput, truncated: false, usage: { inputTokens: 1, outputTokens: 1 } };
}

/** A reply that hit the output ceiling: the caller doubles it and re-asks. */
export function truncatedReply(): ProviderResponse {
  return { toolInput: null, truncated: true, usage: { inputTokens: 1, outputTokens: 1 } };
}

/** A reply with no tool payload at all. */
export function emptyReply(): ProviderResponse {
  return { toolInput: null, truncated: false, usage: { inputTokens: 1, outputTokens: 1 } };
}

/**
 * Serve the scripted replies in order, repeating the last one once exhausted so a
 * test can assert "always fails" without counting attempts. An `Error` is thrown,
 * which is how a transport or API failure reaches the caller.
 */
export function recordingAdapter(...scripted: Scripted[]): Recorder {
  const requests: ProviderRequest[] = [];
  const adapter = vi.fn(async (request: ProviderRequest) => {
    requests.push(request);
    const next = scripted[Math.min(requests.length - 1, scripted.length - 1)] ?? emptyReply();
    if (next instanceof Error) throw next;
    return next;
  });
  return { adapter, requests, calls: () => requests.length };
}

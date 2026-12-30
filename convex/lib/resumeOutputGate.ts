import { ConvexError } from 'convex/values';
import {
  checkResumeOutputInvariants,
  type ResumeOutputFeature,
  type ResumeOutputInvariantOptions,
} from '../../src/lib/ai/utils/resume-output-invariants';

/**
 * Server-side persistence gate for `generatedResumes.saveForUser`.
 *
 * The legitimate flow already enforces the full contract in `convex/aiJob.ts`
 * (sanitizers + assert with prompt-derived options), but the save takes its
 * sections from its caller, so this re-runs the finite invariant contract at
 * the persistence boundary. CV roasts need no such gate: `completeJob`
 * persists them from the job's own, already gated, result.
 *
 * Source-aware options must be derived at the server boundary from the data
 * being persisted, never accepted as a separate assertion; callers that cannot
 * reconstruct source context omit it and run the source-agnostic subset.
 * `allowedPlaceholders` is similar: the resume-builder prompt instructs the
 * model to keep unanswered-gap placeholders (bracketed tokens) verbatim, and
 * the full gate accepts them via the prompt-derived allowlist. Running this
 * subset without that allowlist would reject legitimate output, so
 * `generatedResumes.saveForUser` reconstructs it server-side from the owned aiJob's
 * stored prompt (never from client input) and passes it here. Callers without
 * an aiJob get the strict empty allowlist.
 *
 * Violation excerpts are career data; only invariant ids and paths may reach
 * the error message, logs, or the client.
 */
export function assertPersistableResumeOutput(
  feature: ResumeOutputFeature,
  output: Record<string, unknown>,
  options: Pick<ResumeOutputInvariantOptions, 'allowedPlaceholders' | 'referenceDate' | 'sourceText'> = {},
): void {
  const violations = checkResumeOutputInvariants(feature, output, options);
  if (violations.length === 0) return;
  const summary = violations
    .slice(0, 10)
    .map((violation) => `${violation.id} at ${violation.path || '(root)'}`)
    .join('; ');
  throw new ConvexError(`Output violates the ${feature} persistence contract: ${summary}`);
}

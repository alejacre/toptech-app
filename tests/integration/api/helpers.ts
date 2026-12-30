/**
 * Integration test helpers.
 *
 * Historical context: this file used to mock withAuth/withEntitlement/
 * withRateLimit directly, bypassing all real middleware logic. That made
 * every integration test a mock handshake with no security coverage.
 *
 * New behavior: we mock at the BOUNDARY (Convex HTTP client wrappers) and
 * let the real middleware stack run. Existing tests keep working because
 * the default scenario is "authenticated user with unlimited entitlements
 * and rate-limit allowed."
 *
 * IMPORTANT: `vi.mock` is hoisted per-test-file. That means the boundary
 * mocks must be installed in each test file that needs them. We do that
 * by exporting the `vi.mock` calls through the integration-helpers module
 * and calling `setupApiRouteMocks()` at the top of each test file.
 *
 * For richer scenarios (rate-limit denied, entitlement exhausted, etc.),
 * import directly from `./integration-helpers`.
 */
import { vi } from 'vitest';
import {
  setupIntegrationMocks,
  mockAuthenticatedUser,
  resetIntegrationMocks,
  mockConvexMutation,
} from './integration-helpers';

// Re-export plumbing so test files only need to import from one place.
export { makeJsonRequest, silenceConsoleError } from './integration-helpers';

/**
 * Install the integration mock stack.
 *
 * MUST be called at module top level (not inside describe/it), BEFORE any
 * imports that transitively reach the middleware or the Convex client
 * wrappers. Vitest hoists the underlying `vi.mock` calls to the top of the
 * test file at transform time.
 */
export function setupApiRouteMocks(): void {
  setupIntegrationMocks();
  // Default job-creation mutations, so existing tests that assert
  // jobId === 'fake_job_id_123' keep working.
  mockConvexMutation('aiJobs:create', async () => 'fake_job_id_123');
  mockConvexMutation('aiJobs:enqueue', async () => 'fake_job_id_123');
  mockAuthenticatedUser();
}

/**
 * Reset per-test state. Call in beforeEach.
 * Keeps boundary mocks installed; clears scenario state (auth, mutations).
 */
export function resetApiRouteMocks(): void {
  resetIntegrationMocks();
  mockAuthenticatedUser();
  mockConvexMutation('aiJobs:create', async () => 'fake_job_id_123');
  mockConvexMutation('aiJobs:enqueue', async () => 'fake_job_id_123');
  vi.clearAllMocks();
}

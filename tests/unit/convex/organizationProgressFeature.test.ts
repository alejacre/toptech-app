// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isOrganizationProgressFeatureEnabled,
  requireOrganizationProgressFeatureEnabled,
} from '../../../convex/lib/organizationProgressFeature';

const ENV_NAME = 'ORGANIZATION_PROGRESS_ENABLED';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('organization progress feature configuration', () => {
  it('defaults disabled when the Convex environment value is absent', () => {
    vi.stubEnv(ENV_NAME, 'temporary');
    delete process.env[ENV_NAME];

    expect(isOrganizationProgressFeatureEnabled()).toBe(false);
    expect(() => requireOrganizationProgressFeatureEnabled()).toThrow(/Organization progress sharing is disabled/);
  });

  it('enables only for the exact string true', () => {
    for (const value of ['false', 'TRUE', '1', '']) {
      vi.stubEnv(ENV_NAME, value);
      expect(isOrganizationProgressFeatureEnabled()).toBe(false);
    }

    vi.stubEnv(ENV_NAME, 'true');
    expect(isOrganizationProgressFeatureEnabled()).toBe(true);
    expect(() => requireOrganizationProgressFeatureEnabled()).not.toThrow();
  });

  it('documents both rollout controls as default false', () => {
    const example = readFileSync(resolve(process.cwd(), '.env.example'), 'utf8');

    expect(example).toMatch(/^ORGANIZATION_PROGRESS_ENABLED=false$/m);
    expect(example).toMatch(/^NEXT_PUBLIC_ORGANIZATION_PROGRESS_ENABLED=false$/m);
  });
});

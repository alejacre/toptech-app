// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { bundleProblems } from './_convex-bundle-graph';

describe('Convex bundle import graph', () => {
  it('reaches src/** only through relative imports Convex can bundle', () => {
    expect(bundleProblems()).toEqual([]);
  });
});

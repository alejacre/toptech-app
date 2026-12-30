'use client';

import { useState } from 'react';
import { useConvexAuth, useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';
import type { PrefillSources } from '@/lib/tool-run/prefill';

export type ToolPrefill = NonNullable<typeof api.jobSearch.getToolPrefill._returnType>;

/** Profile context the tools prefill from; undefined while loading or signed out. */
export function useToolPrefill(): ToolPrefill | undefined {
  const { isAuthenticated } = useConvexAuth();
  return useQuery(api.jobSearch.getToolPrefill, isAuthenticated ? {} : 'skip') ?? undefined;
}

/**
 * Runs `apply` once, during render, as soon as the form's prefill sources
 * resolve: the linked job application when `jobAppId` is set (its query
 * result passed as `jobApp`), else the onboarding profile. React's
 * adjust-state-on-render pattern: `apply` may only call this component's own
 * setters. Returns the profile prefill for further reads (the saved Mi CV).
 */
export function usePrefillOnce(
  link: { jobAppId: string | null; jobApp: PrefillSources['jobApp'] | undefined },
  apply: (sources: PrefillSources) => void,
): ToolPrefill | undefined {
  const profile = useToolPrefill();
  const [applied, setApplied] = useState(false);
  const sources: PrefillSources | undefined = link.jobAppId
    ? link.jobApp === undefined
      ? undefined
      : { jobApp: link.jobApp, profile: null }
    : profile && { jobApp: null, profile };
  if (sources && !applied) {
    setApplied(true);
    apply(sources);
  }
  return profile;
}

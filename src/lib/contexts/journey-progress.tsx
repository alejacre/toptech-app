'use client';

import { createContext, use, useMemo } from 'react';
import { useQuery, useConvexAuth } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import {
  COMPLETABLE_TOOLS,
  getCompletedToolIds,
  getNextRecommendedTool,
  type History,
  type MilestoneProgress,
  type ToolEntry,
} from '@/lib/tool-catalogue';

export interface JourneyProgressContextValue {
  /** Tools the user has completed */
  completedTools: string[];
  /** 0-100 progress percentage */
  progressPercent: number;
  /** Next tool the user should do */
  nextRecommendedTool: ToolEntry | null;
  /** Raw activity history from Convex */
  history: History | undefined;
  /** Whether the user has a profile */
  hasProfile: boolean;
  /** Durable personal and program milestone progress */
  milestones: MilestoneProgress | undefined;
  /** Whether data is still loading */
  isLoading: boolean;
}

const JourneyProgressContext = createContext<JourneyProgressContextValue | null>(null);

export function useJourneyProgress(): JourneyProgressContextValue {
  const ctx = use(JourneyProgressContext);
  if (!ctx) throw new Error('useJourneyProgress must be used within JourneyProgressProvider');
  return ctx;
}

export function JourneyProgressProvider({ children }: { children: React.ReactNode }) {
  const { isAuthenticated } = useConvexAuth();
  const history = useQuery(api.dashboard.getMyActivity, isAuthenticated ? {} : 'skip');
  const onboardingStatus = useQuery(api.onboarding.getOnboardingStatus, isAuthenticated ? {} : 'skip');
  const milestones = useQuery(api.milestones.getMyProgress, isAuthenticated ? {} : 'skip');

  const hasProfile = onboardingStatus?.hasProfile ?? false;
  const isLoading =
    isAuthenticated && (history === undefined || onboardingStatus === undefined || milestones === undefined);

  const value = useMemo<JourneyProgressContextValue>(() => {
    if (!history) {
      return {
        completedTools: [],
        progressPercent: 0,
        nextRecommendedTool: null,
        history: undefined,
        hasProfile,
        milestones,
        isLoading,
      };
    }

    const completedTools = getCompletedToolIds(history, hasProfile);

    const completedCount = completedTools.length;
    const totalSteps = COMPLETABLE_TOOLS.length;
    const progressPercent = totalSteps > 0 ? Math.round((completedCount / totalSteps) * 100) : 0;

    const nextRecommendedTool = getNextRecommendedTool(history, hasProfile);

    return {
      completedTools,
      progressPercent,
      nextRecommendedTool,
      history,
      hasProfile,
      milestones,
      isLoading,
    };
  }, [history, hasProfile, milestones, isLoading]);

  return <JourneyProgressContext.Provider value={value}>{children}</JourneyProgressContext.Provider>;
}

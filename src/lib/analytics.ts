import { track } from '@vercel/analytics';
import type { CompanyType } from '@/lib/ai/prompts/mock-interview/types';

type FeatureEvent =
  | 'cv_roast_started'
  | 'cv_roast_completed'
  | 'cv_roast_downloaded'
  | 'cv_roast_email_sent'
  | 'salary_analysis_started'
  | 'salary_analysis_completed'
  | 'salary_analysis_downloaded'
  | 'salary_analysis_email_sent'
  | 'linkedin_review_started'
  | 'linkedin_review_completed'
  | 'linkedin_review_downloaded'
  | 'linkedin_review_email_sent'
  | 'resource_downloaded'
  | 'voice_interview_started'
  | 'voice_interview_ended'
  | 'voice_interview_minutes_exhausted'
  | 'voice_interview_text_fallback_used'
  | 'voice_interview_live_feedback_toggled';

type EventProperties = {
  cv_roast_started: { brutalityLevel: string };
  cv_roast_completed: { brutalityLevel: string };
  cv_roast_downloaded: Record<string, never>;
  cv_roast_email_sent: Record<string, never>;
  salary_analysis_started: Record<string, never>;
  salary_analysis_completed: Record<string, never>;
  salary_analysis_downloaded: Record<string, never>;
  salary_analysis_email_sent: Record<string, never>;
  linkedin_review_started: { mode: 'paste' | 'screenshot' | 'pdf' };
  linkedin_review_completed: { mode: 'paste' | 'screenshot' | 'pdf'; score?: number };
  linkedin_review_downloaded: Record<string, never>;
  linkedin_review_email_sent: Record<string, never>;
  resource_downloaded: { resourceId: string; resourceName: string };
  voice_interview_started: VoiceInterviewStartedProps;
  voice_interview_ended: VoiceInterviewEndedProps;
  voice_interview_minutes_exhausted: Record<string, never>;
  voice_interview_text_fallback_used: Record<string, never>;
  voice_interview_live_feedback_toggled: { on: boolean };
};

/** Enums only: never the typed company name, the role or the transcript. */
export type VoiceInterviewStartedProps = {
  language: 'es' | 'en' | 'fr' | 'it';
  interviewType: 'behavioral' | 'technical' | 'mixed';
  durationMinutes: number;
  company: CompanyType;
  liveFeedback: boolean;
};

export type VoiceInterviewEndedProps = {
  seconds: number;
  completed: boolean;
  engine: 'gpt-realtime-2.1';
  reason: 'user' | 'interviewer' | 'limit' | 'error';
};

function trackEvent<T extends FeatureEvent>(event: T, properties?: EventProperties[T]) {
  try {
    track(event, properties || {});
  } catch (error) {
    // Silently fail - analytics should never break the app
    console.debug('Analytics error:', error);
  }
}

// Mirror the literal unions enforced by convex/featureEvents.ts `track`.
export type FunnelFeature = 'cvRoast' | 'salary' | 'linkedin' | 'mockInterview' | 'coverLetter' | 'resumeBuilder';
export type FunnelEvent = 'started' | 'completed' | 'error';

type FunnelTrackerFn = (feature: FunnelFeature, event: FunnelEvent) => void;

/**
 * Callback registered by useTrackEvent hook.
 * Allows non-React code to fire Convex funnel events.
 */
let funnelTracker: FunnelTrackerFn | null = null;

export function setFunnelTracker(tracker: FunnelTrackerFn | null): void {
  funnelTracker = tracker;
}

function trackFunnel(feature: FunnelFeature, event: FunnelEvent) {
  funnelTracker?.(feature, event);
}

// Convenience functions for common events
export const analytics = {
  cvRoastStarted: (brutalityLevel: string) => {
    trackEvent('cv_roast_started', { brutalityLevel });
    trackFunnel('cvRoast', 'started');
  },
  cvRoastCompleted: (brutalityLevel: string) => {
    trackEvent('cv_roast_completed', { brutalityLevel });
    trackFunnel('cvRoast', 'completed');
  },
  cvRoastDownloaded: () => trackEvent('cv_roast_downloaded'),
  cvRoastEmailSent: () => trackEvent('cv_roast_email_sent'),

  // Never send free-text career data as Vercel custom-event properties.
  salaryAnalysisStarted: () => {
    trackEvent('salary_analysis_started');
    trackFunnel('salary', 'started');
  },
  salaryAnalysisCompleted: () => {
    trackEvent('salary_analysis_completed');
    trackFunnel('salary', 'completed');
  },
  salaryAnalysisDownloaded: () => trackEvent('salary_analysis_downloaded'),
  salaryAnalysisEmailSent: () => trackEvent('salary_analysis_email_sent'),

  linkedinReviewStarted: (mode: 'paste' | 'screenshot' | 'pdf') => {
    trackEvent('linkedin_review_started', { mode });
    trackFunnel('linkedin', 'started');
  },
  linkedinReviewCompleted: (mode: 'paste' | 'screenshot' | 'pdf', score?: number) => {
    trackEvent('linkedin_review_completed', { mode, score });
    trackFunnel('linkedin', 'completed');
  },
  linkedinReviewDownloaded: () => trackEvent('linkedin_review_downloaded'),
  linkedinReviewEmailSent: () => trackEvent('linkedin_review_email_sent'),

  resourceDownloaded: (resourceId: string, resourceName: string) =>
    trackEvent('resource_downloaded', { resourceId, resourceName }),

  // New: features without existing Vercel analytics events
  mockInterviewStarted: () => trackFunnel('mockInterview', 'started'),
  mockInterviewCompleted: () => trackFunnel('mockInterview', 'completed'),
  voiceInterviewStarted: (props: VoiceInterviewStartedProps) => trackEvent('voice_interview_started', props),
  voiceInterviewEnded: (props: VoiceInterviewEndedProps) => trackEvent('voice_interview_ended', props),
  voiceInterviewMinutesExhausted: () => trackEvent('voice_interview_minutes_exhausted'),
  voiceInterviewTextFallbackUsed: () => trackEvent('voice_interview_text_fallback_used'),
  voiceInterviewLiveFeedbackToggled: (on: boolean) => trackEvent('voice_interview_live_feedback_toggled', { on }),
  coverLetterStarted: () => trackFunnel('coverLetter', 'started'),
  coverLetterCompleted: () => trackFunnel('coverLetter', 'completed'),
  resumeBuilderStarted: () => trackFunnel('resumeBuilder', 'started'),
  resumeBuilderCompleted: () => trackFunnel('resumeBuilder', 'completed'),
};

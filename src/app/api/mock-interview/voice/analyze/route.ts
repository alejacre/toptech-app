import { NextResponse } from 'next/server';
import { z } from 'zod';
import { withRateLimit } from '@/lib/api/with-rate-limit';
import { withAuth } from '@/lib/api/with-auth';
import { createAiJobRoute } from '@/lib/api/create-ai-job-route';
import { fetchProfileContext } from '@/lib/api/profile-utils';
import { buildVoiceInterviewAnalysisJobParams } from '@/lib/ai/prompts/mock-interview/voice-analysis';
import { loadVoiceSessionContext, type VoiceSessionContext } from '@/lib/voice-interview/context';
import type { CompanyType } from '@/lib/ai/prompts/mock-interview/types';
import type { SeniorityLevel } from '@/lib/constants/form-options';
import { hasAnalysableAnswers } from '../../../../../../convex/lib/voiceAnalysis';
import { api } from '../../../../../../convex/_generated/api';
import type { Id } from '../../../../../../convex/_generated/dataModel';

export const maxDuration = 10;

const schema = z.object({
  sessionId: z.string().min(1).max(64),
  locale: z.enum(['es', 'en', 'fr', 'it']),
});

type Session = NonNullable<Awaited<ReturnType<typeof loadSession>>>;

async function loadSession(convex: Parameters<Parameters<typeof withAuth>[0]>[1]['convex'], sessionId: string) {
  return convex.query(api.voiceInterviews.getSession, { sessionId: sessionId as Id<'voiceInterviewSessions'> });
}

/**
 * Starts the whole-interview analysis of a finished voice call. The transcript
 * is read from the server-stored session, never from this request.
 */
const handler = createAiJobRoute({
  jobType: 'mockInterviewVoice',
  schema,
  jobErrorMessage: 'Error al iniciar el análisis',
  loadContext: async (auth, data) => {
    const session = await loadSession(auth.convex, data.sessionId).catch(() => null);
    if (!session) return NextResponse.json({ success: false, error: 'NOT_FOUND' }, { status: 404 });
    if (session.mockInterviewId) {
      return NextResponse.json({ success: true, resultId: session.mockInterviewId });
    }
    if (!hasAnalysableAnswers(session)) {
      return NextResponse.json({ success: false, error: 'NO_ANSWERS' }, { status: 400 });
    }
    // A retry while the first analysis still runs follows that job.
    if (session.analysisJobId) {
      const job = await auth.convex.query(api.aiJobs.getStatus, { jobId: session.analysisJobId });
      if (job && (job.status === 'pending' || job.status === 'processing')) {
        return NextResponse.json({ success: true, jobId: session.analysisJobId });
      }
    }
    // The report must read what the interviewer read: a failed CV or posting
    // read fails the request (retryable) instead of analysing without them.
    const [profileContext, voice] = await Promise.all([
      fetchProfileContext(auth, data.locale),
      loadVoiceSessionContext(auth.convex, session, 'strict'),
    ]);
    return { profileContext: profileContext ?? '', session, voice };
  },
  buildJobParams: (data, context: { session: Session; profileContext: string; voice: VoiceSessionContext }) =>
    buildVoiceInterviewAnalysisJobParams({
      company: context.session.company as CompanyType,
      companyName: context.voice.companyName,
      role: context.session.role,
      seniority: context.session.seniority as SeniorityLevel | undefined,
      interviewType: context.session.interviewType,
      locale: data.locale,
      interviewLanguage: context.session.language,
      transcript: context.session.transcript ?? [],
      profileContext: context.profileContext || undefined,
      jobDescription: context.voice.job?.description,
      cvText: context.voice.cv?.text,
      insights: context.voice.insights,
    }),
  persistContext: (data, context) => ({
    feature: 'mockInterviewVoice',
    voiceSessionId: context.session._id,
    jobApplicationId: context.session.jobApplicationId,
    locale: data.locale,
  }),
});

export const POST = withRateLimit(withAuth(handler));

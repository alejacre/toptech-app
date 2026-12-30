import { mutation, query, type MutationCtx } from './_generated/server';
import { v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { getAuthUserId } from './auth';
import { getFeatureByIdForCurrentUser } from './lib/featureHelpers';
import { requireAuthenticatedUser } from './lib/authHelpers';
import { issueUploadUrl } from './lib/recordedAudio';
import { afterFeatureRowInserted } from './lib/featureRows';

/**
 * Signed upload URL for a recorded answer. The voice interview streams audio
 * over WebRTC and never uploads; the onboarding interview still records its
 * answers through this (see `lib/recordedAudio.ts`).
 */
export const generateAudioUploadUrl = mutation({
  args: {},
  handler: async (ctx) => {
    const userId = await requireAuthenticatedUser(ctx);
    return await issueUploadUrl(ctx, userId);
  },
});

export const getMyRecent = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const items = await ctx.db
      .query('mockInterviews')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .take(5);

    return items.map((m) => ({
      id: m._id,
      // The typed name, when the candidate practiced with the generic bank.
      company: m.companyName ?? m.company,
      // Voice rows store the role as their label; legacy rows one question.
      question: (m.format === 'voice' ? (m.role ?? m.question) : m.question).slice(0, 100),
      format: m.format,
      durationSeconds: m.durationSeconds,
      score: m.analysis.overallScore,
      title: m.title,
      seniorityLevel: m.seniorityLevel,
      createdAt: m.createdAt,
    }));
  },
});

export const getById = query({
  args: { id: v.id('mockInterviews') },
  handler: async (ctx, { id }) => getFeatureByIdForCurrentUser(ctx, id),
});

/** The caller's answers of one full interview, in the order they were analyzed. */
export const getSession = query({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const items = await ctx.db
      .query('mockInterviews')
      .withIndex('by_user_session', (q) => q.eq('userId', userId).eq('sessionId', sessionId))
      .collect();

    return items
      .sort((a, b) => a.createdAt - b.createdAt)
      .map((m) => ({
        id: m._id,
        aiJobId: m.aiJobId,
        company: m.company,
        companyName: m.companyName,
        question: m.question,
        questionCategory: m.questionCategory,
        questionType: m.questionType,
        seniorityLevel: m.seniorityLevel,
        analysis: m.analysis,
        createdAt: m.createdAt,
      }));
  },
});

export const getByQuestion = query({
  args: { question: v.string() },
  handler: async (ctx, { question }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const items = await ctx.db
      .query('mockInterviews')
      .withIndex('by_user_question', (q) => q.eq('userId', userId).eq('question', question))
      .order('desc')
      .collect();

    return items.map((m) => ({
      id: m._id,
      company: m.company,
      score: m.analysis.overallScore,
      title: m.title,
      createdAt: m.createdAt,
    }));
  },
});

type MockInterviewFields = Omit<Doc<'mockInterviews'>, '_id' | '_creationTime' | 'userId' | 'createdAt'>;

/**
 * Insert one mock interview and run its side effects (counts, the "Primera
 * entrevista" badge). Callers own authentication, quota and ownership.
 */
export async function insertMockInterview(
  ctx: MutationCtx,
  userId: Id<'users'>,
  fields: MockInterviewFields,
): Promise<Id<'mockInterviews'>> {
  const interviewId = await ctx.db.insert('mockInterviews', { userId, ...fields, createdAt: Date.now() });
  await afterFeatureRowInserted(ctx, 'mockInterviews', userId);
  return interviewId;
}

import { query } from './_generated/server';
import type { QueryCtx } from './_generated/server';
import type { Id } from './_generated/dataModel';
import { getAuthUserId } from './auth';
import { withSalaryContextDefaults } from '../src/lib/salary/config';

const RECORD_LIMIT = 20;

export const getMyActivity = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return {
        cvRoasts: [],
        salaryAnalyses: [],
        linkedinReviews: [],
        mockInterviews: [],
        coverLetters: [],
        generatedResumes: [],
        resumeDocuments: [],
        jobApplications: [],
        selfMaps: [],
      };
    }

    return loadMyActivity(ctx, userId);
  },
});

/** The user's recent activity per feature; shared by the dashboard and the assistant. */
export async function loadMyActivity(ctx: QueryCtx, userId: Id<'users'>) {
  // Fetch all activity types in parallel
  const [
    cvRoasts,
    salaryAnalyses,
    linkedinReviews,
    mockInterviews,
    coverLetters,
    generatedResumes,
    resumeDocuments,
    jobApplications,
    selfMaps,
  ] = await Promise.all([
    ctx.db
      .query('cvRoasts')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .take(RECORD_LIMIT),
    ctx.db
      .query('salaryAnalyses')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .take(RECORD_LIMIT),
    ctx.db
      .query('linkedinReviews')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .take(RECORD_LIMIT),
    ctx.db
      .query('mockInterviews')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .take(RECORD_LIMIT),
    ctx.db
      .query('coverLetters')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .take(RECORD_LIMIT),
    ctx.db
      .query('generatedResumes')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .take(RECORD_LIMIT),
    ctx.db
      .query('resumeDocuments')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .order('desc')
      .take(RECORD_LIMIT),
    ctx.db
      .query('jobApplications')
      .withIndex('by_userId', (q) => q.eq('userId', userId))
      .order('desc')
      .take(RECORD_LIMIT),
    ctx.db
      .query('selfMaps')
      .withIndex('by_user_created', (q) => q.eq('userId', userId))
      .order('desc')
      .take(1),
  ]);

  // Transform data for frontend consumption
  return {
    cvRoasts: cvRoasts.map((r) => ({
      id: r._id,
      type: 'cv' as const,
      brutalityLevel: r.brutalityLevel,
      verdict: r.analysis.sixSecondVerdict.slice(0, 100),
      createdAt: r.createdAt,
    })),
    salaryAnalyses: salaryAnalyses.map((s) => {
      const formData = withSalaryContextDefaults(s.formData);
      return {
        id: s._id,
        type: 'salary' as const,
        role: formData.role,
        location: formData.location,
        countryCode: formData.countryCode,
        currencyCode: formData.currencyCode,
        payPeriod: formData.payPeriod,
        locale: formData.locale,
        baseRange: s.analysis.baseRange,
        createdAt: s.createdAt,
      };
    }),
    linkedinReviews: linkedinReviews.map((l) => ({
      id: l._id,
      type: 'linkedin' as const,
      score: l.analysis.overallScore,
      verdict: l.analysis.sevenSecondVerdict.slice(0, 100),
      createdAt: l.createdAt,
    })),
    mockInterviews: mockInterviews.map((m) => ({
      id: m._id,
      type: 'interview' as const,
      company: m.company,
      question: m.question.slice(0, 100),
      score: m.analysis.overallScore,
      createdAt: m.createdAt,
    })),
    coverLetters: coverLetters.map((c) => ({
      id: c._id,
      type: 'coverLetter' as const,
      company: c.company,
      role: c.role,
      createdAt: c.createdAt,
    })),
    generatedResumes: generatedResumes.map((r) => ({
      id: r._id,
      type: 'resume' as const,
      targetRole: r.extras?.targetRole ?? null,
      createdAt: r.createdAt,
    })),
    resumeDocuments: resumeDocuments.map((d) => ({
      id: d._id,
      type: 'resumeDocument' as const,
      title: d.title,
      updatedAt: d.updatedAt,
      createdAt: d.createdAt,
    })),
    jobApplications: jobApplications.map((job) => ({
      id: job._id,
      type: 'jobApplication' as const,
      company: job.company,
      role: job.role,
      status: job.status,
      createdAt: job.createdAt,
    })),
    selfMaps: selfMaps.map((m) => ({ id: m._id, createdAt: m.createdAt })),
  };
}

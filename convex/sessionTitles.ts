import { internalAction, internalMutation, internalQuery } from './_generated/server';
import { internal } from './_generated/api';
import { v, type Validator } from 'convex/values';
import { generateSessionTitle, type SessionTitleToolType } from '../src/lib/ai/generate-title';
import { resolveLocale } from '../src/i18n/locales';
import type { Id } from './_generated/dataModel';
import { AI_JOB_TITLE_TABLES, type AiJobTitleTable } from '../src/lib/constants/ai-job-types';

/**
 * Short session titles for rows that `completeJob` persisted. They used to be
 * requested by the browser after the save, so a closed tab left the row
 * untitled; now they are generated once the row has committed. A title is
 * optional: any failure leaves the row untitled.
 */

/** A row of one of the titled tables, with its id typed by its table. */
export type TitledRecord = { [T in AiJobTitleTable]: { table: T; id: Id<T> } }[AiJobTitleTable];

const recordValidator = v.union(
  ...AI_JOB_TITLE_TABLES.map((table) => v.object({ table: v.literal(table), id: v.id(table) })),
) as Validator<TitledRecord, 'required', 'id' | 'table'>;

export const generate = internalAction({
  args: { record: recordValidator, locale: v.string() },
  handler: async (ctx, { record, locale }) => {
    const source = await ctx.runQuery(internal.sessionTitles.getTitleSource, { record });
    if (!source) return;
    let call: { model: string; inputTokens: number; outputTokens: number } | undefined;
    const title = await generateSessionTitle(source.toolType, source.context, resolveLocale(locale), (made) => {
      call = { model: made.model, inputTokens: made.inputTokens, outputTokens: made.outputTokens };
    });
    // The title call has no aiJobs row, so its tokens go to the ledger here.
    if (call) await ctx.runMutation(internal.aiSpend.recordModelCall, { userId: source.userId, call });
    if (title) await ctx.runMutation(internal.sessionTitles.setTitle, { record, title });
  },
});

/** The summary the title prompt needs, or null when the row is gone or already titled. */
export const getTitleSource = internalQuery({
  args: { record: recordValidator },
  handler: async (
    ctx,
    { record },
  ): Promise<{ toolType: SessionTitleToolType; context: Record<string, unknown>; userId: Id<'users'> } | null> => {
    switch (record.table) {
      case 'cvRoasts': {
        const row = await ctx.db.get(record.id);
        if (!row || row.title) return null;
        return {
          toolType: 'cvRoast',
          userId: row.userId,
          context: {
            brutalityLevel: row.brutalityLevel,
            overallScore: row.analysis.overallScore,
            targetRole: row.targetRole,
          },
        };
      }
      case 'salaryAnalyses': {
        const row = await ctx.db.get(record.id);
        if (!row || row.title) return null;
        return {
          toolType: 'salary',
          userId: row.userId,
          context: {
            role: row.formData.role,
            location: row.formData.location,
            salaryLow: row.analysis.baseRange.low,
            salaryHigh: row.analysis.baseRange.high,
            countryCode: row.formData.countryCode,
            currencyCode: row.formData.currencyCode,
            payPeriod: row.formData.payPeriod,
          },
        };
      }
      case 'linkedinReviews': {
        const row = await ctx.db.get(record.id);
        if (!row || row.title) return null;
        return {
          toolType: 'linkedin',
          userId: row.userId,
          context: { overallScore: row.analysis.overallScore, targetRole: row.profileData.targetRole },
        };
      }
      case 'mockInterviews': {
        const row = await ctx.db.get(record.id);
        if (!row || row.title) return null;
        return {
          toolType: 'interview',
          userId: row.userId,
          context: {
            company: row.companyName ?? row.company,
            questionCategory: row.questionCategory,
            overallScore: row.analysis.overallScore,
          },
        };
      }
    }
  },
});

export const setTitle = internalMutation({
  args: { record: recordValidator, title: v.string() },
  handler: async (ctx, { record, title }) => {
    const row = await ctx.db.get(record.id);
    if (!row || row.title) return;
    await ctx.db.patch(record.id, { title });
  },
});

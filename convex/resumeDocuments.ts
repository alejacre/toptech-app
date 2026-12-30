import { mutation, query } from './_generated/server';
import type { MutationCtx, QueryCtx } from './_generated/server';
import type { Doc, Id } from './_generated/dataModel';
import { v } from 'convex/values';
import { ConvexError } from 'convex/values';
import { getAuthUserId } from '@convex-dev/auth/server';
import { requireAuthenticatedUser } from './lib/authHelpers';
import { requireOwnedCvRoast, requireOwnedJobApplication } from './lib/ownership';
import { afterFeatureRowInserted, awardAchievement } from './lib/featureRows';
import { countRow } from './lib/tableCounts';
import { formatShapeErrors, validateAgainstConvex } from './lib/convexShape';
import {
  resumeDocumentContentFields,
  resumeDocumentContentOf,
  resumeDocumentContentValidator,
  resumeDocumentSettingsFields,
  RESUME_DOCUMENT_LIMITS,
  type ResumeDocumentContent,
} from './lib/resumeDocumentValidators';
import { normalizeResumeDocumentContent } from '../src/lib/ai/utils/normalize-resume-document';
import { importGeneratedResume } from '../src/lib/resume/import-generated-resume';
import { APPENDABLE_LISTS, appendItem as appendItemTo, sectionOfPath } from '../src/lib/resume/document-paths';
import { markEdited } from '../src/lib/resume/edited-paths';

/**
 * "Mi CV": user-owned, editable, structured resume documents.
 *
 * Every function here is internet-reachable (ADR 0001), so each one derives
 * the caller from the auth context and checks ownership of every id it
 * touches. None of these consume quota: the billable unit is the AI assist
 * (`resumeAssists`), recorded by `aiJobs.completeJob`.
 */

const RECENT_LIMIT = 20;
const MAX_EDITED_PATHS = 500;

/** Load a document only if it belongs to `userId`; throws otherwise. */
async function requireOwnedDocument(
  ctx: QueryCtx | MutationCtx,
  userId: Id<'users'>,
  id: Id<'resumeDocuments'>,
): Promise<Doc<'resumeDocuments'>> {
  const doc = await ctx.db.get(id);
  if (!doc || doc.userId !== userId) throw new ConvexError('Resume document not found');
  return doc;
}

/**
 * Contact fields the source did not carry, taken from the account. The legacy
 * builder never stored contact details and an extraction can miss them, and an
 * empty header is the first thing the user sees in the editor.
 */
async function fillHeaderFromAccount(
  ctx: QueryCtx | MutationCtx,
  userId: Id<'users'>,
  content: ResumeDocumentContent,
): Promise<ResumeDocumentContent> {
  const user = await ctx.db.get(userId);
  if (!user) return content;
  const header = { ...content.header };
  if (!header.name && user.name) header.name = user.name.slice(0, RESUME_DOCUMENT_LIMITS.headerField);
  if (!header.email && user.email) header.email = user.email.slice(0, RESUME_DOCUMENT_LIMITS.headerField);
  if (!header.phone && user.phone) header.phone = user.phone.slice(0, RESUME_DOCUMENT_LIMITS.headerField);
  return { ...content, header };
}

/** Enforce the size caps the Zod layer cannot see (this mutation is public). */
function assertWithinLimits(content: ResumeDocumentContent): void {
  const L = RESUME_DOCUMENT_LIMITS;
  const tooLong = (value: string | undefined, max: number) => (value?.length ?? 0) > max;
  if (
    tooLong(content.summary, L.summary) ||
    Object.values(content.header).some((value) => tooLong(value, L.headerField)) ||
    content.experiences.length > L.experiences ||
    content.experiences.some(
      (exp) =>
        tooLong(exp.company, L.headerField) ||
        tooLong(exp.role, L.headerField) ||
        tooLong(exp.location, L.headerField) ||
        tooLong(exp.startDate, L.date) ||
        tooLong(exp.endDate, L.date) ||
        exp.bullets.length > L.bulletsPerExperience ||
        exp.bullets.some((b) => tooLong(b, L.bullet)),
    ) ||
    content.education.length > L.education ||
    content.education.some(
      (edu) =>
        tooLong(edu.school, L.headerField) ||
        tooLong(edu.degree, L.headerField) ||
        tooLong(edu.field, L.headerField) ||
        tooLong(edu.startDate, L.date) ||
        tooLong(edu.endDate, L.date),
    ) ||
    content.skills.length > L.skills ||
    content.skills.some((s) => tooLong(s, L.listItem)) ||
    content.languages.length > L.languages ||
    content.languages.some((s) => tooLong(s, L.listItem)) ||
    content.certifications.length > L.certifications ||
    content.certifications.some((s) => tooLong(s, L.listItem)) ||
    content.customSections.length > L.customSections ||
    content.customSections.some(
      (s) =>
        tooLong(s.title, L.headerField) || s.items.length > L.customItems || s.items.some((i) => tooLong(i, L.bullet)),
    )
  ) {
    throw new ConvexError('Resume document exceeds size limits');
  }
}

/** Trimmed, length-capped target role; empty means "not set". */
function cleanTargetRole(value: string | undefined): string | undefined {
  const role = value?.trim().slice(0, RESUME_DOCUMENT_LIMITS.targetRole);
  return role || undefined;
}

const EDITED_PATH_PATTERN = /^[a-zA-Z]+(\.[a-zA-Z0-9]+)*$/;

/** Dedupe, drop malformed entries and bound the set; the client keeps it coherent. */
function sanitizeEditedPaths(paths: string[]): string[] {
  const clean = new Set<string>();
  for (const path of paths) {
    const trimmed = path.trim();
    if (trimmed && trimmed.length <= 80 && EDITED_PATH_PATTERN.test(trimmed)) clean.add(trimmed);
  }
  return [...clean].slice(-MAX_EDITED_PATHS);
}

function summarize(doc: Doc<'resumeDocuments'>) {
  return {
    id: doc._id,
    title: doc.title,
    locale: doc.locale,
    name: doc.header.name ?? null,
    jobApplicationId: doc.jobApplicationId ?? null,
    parentDocumentId: doc.parentDocumentId ?? null,
    experienceCount: doc.experiences.length,
    targetRole: doc.targetRole ?? null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export const getMyRecent = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const docs = await ctx.db
      .query('resumeDocuments')
      .withIndex('by_user_created', (q) => q.eq('userId', userId))
      .order('desc')
      .take(RECENT_LIMIT);
    return docs.map(summarize);
  },
});

/** Variants of a document (per job application). Only the owner's. */
export const getVariants = query({
  args: { id: v.id('resumeDocuments') },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];
    const parent = await ctx.db.get(id);
    if (!parent || parent.userId !== userId) return [];
    const variants = await ctx.db
      .query('resumeDocuments')
      .withIndex('by_parent', (q) => q.eq('parentDocumentId', id))
      .collect();
    return variants.filter((d) => d.userId === userId).map(summarize);
  },
});

/** The newest document created from a roast, so the roast page opens it instead of creating another. */
export const getForRoast = query({
  args: { roastId: v.id('cvRoasts') },
  handler: async (ctx, { roastId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const docs = await ctx.db
      .query('resumeDocuments')
      .withIndex('by_sourceRoast', (q) => q.eq('sourceRoastId', roastId))
      .order('desc')
      .collect();
    const own = docs.find((d) => d.userId === userId && !d.parentDocumentId) ?? docs.find((d) => d.userId === userId);
    return own ? summarize(own) : null;
  },
});

export const getById = query({
  args: { id: v.id('resumeDocuments') },
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;
    const doc = await ctx.db.get(id);
    if (!doc || doc.userId !== userId) return null;
    return doc;
  },
});

/** Create an empty or client-authored document. Free. */
export const create = mutation({
  args: {
    title: v.string(),
    locale: v.string(),
    content: v.optional(resumeDocumentContentValidator),
    /** Exactly which fields of `content` the person typed; defaults to the whole document. */
    userEditedPaths: v.optional(v.array(v.string())),
    ...resumeDocumentSettingsFields,
    sourceRoastId: v.optional(v.id('cvRoasts')),
    jobApplicationId: v.optional(v.id('jobApplications')),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuthenticatedUser(ctx);
    if (args.sourceRoastId) await requireOwnedCvRoast(ctx, userId, args.sourceRoastId);
    await requireOwnedJobApplication(ctx, userId, args.jobApplicationId);
    const title = args.title.trim().slice(0, RESUME_DOCUMENT_LIMITS.title);
    if (!title) throw new ConvexError('Title is required');
    // Contact fields the person left empty come from the account, as on import.
    const content = await fillHeaderFromAccount(ctx, userId, normalizeResumeDocumentContent(args.content ?? {}));
    assertWithinLimits(content);
    const now = Date.now();
    const id = await ctx.db.insert('resumeDocuments', {
      userId,
      title,
      locale: args.locale,
      ...content,
      targetRole: cleanTargetRole(args.targetRole),
      careerLevel: args.careerLevel,
      template: args.template,
      sourceRoastId: args.sourceRoastId,
      jobApplicationId: args.jobApplicationId,
      // A client-authored body is the user's own text from the first byte.
      userEditedPaths: args.userEditedPaths
        ? sanitizeEditedPaths(args.userEditedPaths)
        : args.content
          ? ['document']
          : [],
      createdAt: now,
      updatedAt: now,
    });
    await afterFeatureRowInserted(ctx, 'resumeDocuments', userId);
    return id;
  },
});

/**
 * Turn a completed `resumeExtract` job into a document. The body is read from
 * the job's server-stored result, never from the client, so what gets saved is
 * exactly what the extraction gate accepted. Idempotent per job.
 */
export const createFromExtraction = mutation({
  args: {
    aiJobId: v.id('aiJobs'),
    title: v.string(),
    locale: v.string(),
    sourceRoastId: v.optional(v.id('cvRoasts')),
    jobApplicationId: v.optional(v.id('jobApplications')),
    ...resumeDocumentSettingsFields,
  },
  handler: async (ctx, args) => {
    const userId = await requireAuthenticatedUser(ctx);

    const existing = await ctx.db
      .query('resumeDocuments')
      .withIndex('by_aiJobId', (q) => q.eq('sourceAiJobId', args.aiJobId))
      .first();
    if (existing) {
      if (existing.userId !== userId) throw new ConvexError('Resume document not found');
      return existing._id;
    }

    const job = await ctx.db.get(args.aiJobId);
    if (!job || job.userId !== userId || job.type !== 'resumeExtract') throw new ConvexError('AI job not found');
    if (job.status !== 'completed' || !job.result) throw new ConvexError('Extraction has not completed');
    if (args.sourceRoastId) await requireOwnedCvRoast(ctx, userId, args.sourceRoastId);
    await requireOwnedJobApplication(ctx, userId, args.jobApplicationId);

    const shapeErrors = validateAgainstConvex(resumeDocumentContentValidator, job.result);
    if (shapeErrors.length > 0) {
      throw new ConvexError(`Extraction result is not a valid document: ${formatShapeErrors(shapeErrors)}`);
    }
    const content = await fillHeaderFromAccount(ctx, userId, job.result as ResumeDocumentContent);
    assertWithinLimits(content);

    const title = args.title.trim().slice(0, RESUME_DOCUMENT_LIMITS.title) || content.header.name || 'CV';
    const now = Date.now();
    const id = await ctx.db.insert('resumeDocuments', {
      userId,
      title,
      locale: args.locale,
      ...content,
      targetRole: cleanTargetRole(args.targetRole),
      careerLevel: args.careerLevel,
      template: args.template,
      sourceRoastId: args.sourceRoastId,
      sourceAiJobId: args.aiJobId,
      jobApplicationId: args.jobApplicationId,
      userEditedPaths: [],
      createdAt: now,
      updatedAt: now,
    });
    await afterFeatureRowInserted(ctx, 'resumeDocuments', userId);
    // A CV extracted into Mi CV is the user's first resume; a blank, imported or duplicated one is not.
    await awardAchievement(ctx, userId, 'resume');
    return id;
  },
});

/**
 * Seed a document from a legacy one-shot builder result. No AI, no quota: the
 * text was already gated when it was generated. Idempotent per source row.
 */
export const importFromGeneratedResume = mutation({
  args: { generatedResumeId: v.id('generatedResumes'), title: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const userId = await requireAuthenticatedUser(ctx);
    const existing = await ctx.db
      .query('resumeDocuments')
      .withIndex('by_importedFrom', (q) => q.eq('importedFromResumeId', args.generatedResumeId))
      .first();
    if (existing) {
      if (existing.userId !== userId) throw new ConvexError('Resume document not found');
      return existing._id;
    }
    const legacy = await ctx.db.get(args.generatedResumeId);
    if (!legacy || legacy.userId !== userId) throw new ConvexError('Generated resume not found');
    const content = await fillHeaderFromAccount(
      ctx,
      userId,
      normalizeResumeDocumentContent(importGeneratedResume(legacy)),
    );
    assertWithinLimits(content);
    const now = Date.now();
    const title =
      args.title?.trim().slice(0, RESUME_DOCUMENT_LIMITS.title) ||
      content.header.name ||
      legacy.extras?.targetRole ||
      'CV';
    const id = await ctx.db.insert('resumeDocuments', {
      userId,
      title,
      locale: legacy.locale,
      ...content,
      sourceRoastId: legacy.roastId,
      importedFromResumeId: legacy._id,
      jobApplicationId: legacy.jobApplicationId,
      userEditedPaths: [],
      createdAt: now,
      updatedAt: now,
    });
    await afterFeatureRowInserted(ctx, 'resumeDocuments', userId);
    return id;
  },
});

/**
 * Persist edits. `patch` carries only the sections that changed;
 * `userEditedPaths` is the full set of what the user typed (e.g.
 * `experiences.0.bullets.2`, `summary`), re-indexed by the client when items
 * move, so the UI and the exports can mark it as the user's own text. Free.
 */
export const updateSections = mutation({
  args: {
    id: v.id('resumeDocuments'),
    title: v.optional(v.string()),
    patch: v.object({
      header: v.optional(resumeDocumentContentFields.header),
      summary: v.optional(resumeDocumentContentFields.summary),
      experiences: v.optional(resumeDocumentContentFields.experiences),
      education: v.optional(resumeDocumentContentFields.education),
      skills: v.optional(resumeDocumentContentFields.skills),
      languages: v.optional(resumeDocumentContentFields.languages),
      certifications: v.optional(resumeDocumentContentFields.certifications),
      customSections: v.optional(resumeDocumentContentFields.customSections),
    }),
    userEditedPaths: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuthenticatedUser(ctx);
    const doc = await requireOwnedDocument(ctx, userId, args.id);
    const definedPatch = Object.fromEntries(
      Object.entries(args.patch).filter(([, value]) => value !== undefined),
    ) as Partial<ResumeDocumentContent>;
    const next: ResumeDocumentContent = { ...resumeDocumentContentOf(doc), ...definedPatch };
    assertWithinLimits(next);
    const title = args.title?.trim().slice(0, RESUME_DOCUMENT_LIMITS.title);
    await ctx.db.patch(args.id, {
      ...definedPatch,
      ...(title ? { title } : {}),
      userEditedPaths: sanitizeEditedPaths(args.userEditedPaths),
      updatedAt: Date.now(),
    });
    return args.id;
  },
});

/**
 * Change the document settings (target role, career stage, template). They
 * steer the editor and the export; none of them touches the CV body. Free.
 */
export const updateSettings = mutation({
  args: { id: v.id('resumeDocuments'), ...resumeDocumentSettingsFields },
  handler: async (ctx, args) => {
    const userId = await requireAuthenticatedUser(ctx);
    await requireOwnedDocument(ctx, userId, args.id);
    await ctx.db.patch(args.id, {
      ...(args.targetRole !== undefined ? { targetRole: cleanTargetRole(args.targetRole) } : {}),
      ...(args.careerLevel !== undefined ? { careerLevel: args.careerLevel } : {}),
      ...(args.template !== undefined ? { template: args.template } : {}),
      updatedAt: Date.now(),
    });
    return args.id;
  },
});

/**
 * Append one item (a bullet to an experience, or a skill, language or
 * certification) read and written in one transaction, so parallel adds, e.g.
 * an assistant adding several missing keywords at once, cannot overwrite each
 * other. A duplicate is not written. The new item is marked as edited by the
 * user: it never went through an AI assist's grounding check.
 */
const APPEND_CAPS = {
  bullets: RESUME_DOCUMENT_LIMITS.bulletsPerExperience,
  skills: RESUME_DOCUMENT_LIMITS.skills,
  languages: RESUME_DOCUMENT_LIMITS.languages,
  certifications: RESUME_DOCUMENT_LIMITS.certifications,
} as const;

export const appendItem = mutation({
  args: {
    id: v.id('resumeDocuments'),
    list: v.union(...APPENDABLE_LISTS.map((list) => v.literal(list))),
    text: v.string(),
    experienceIndex: v.optional(v.number()),
  },
  returns: v.object({ path: v.string(), added: v.boolean() }),
  handler: async (ctx, args) => {
    const userId = await requireAuthenticatedUser(ctx);
    const doc = await requireOwnedDocument(ctx, userId, args.id);
    const text = args.text.trim();
    if (!text) throw new ConvexError('Item text is empty');
    if (args.list === 'bullets' && args.experienceIndex === undefined) {
      throw new ConvexError('experienceIndex is required to add a bullet');
    }
    const result = appendItemTo(resumeDocumentContentOf(doc), args.list, text, args.experienceIndex);
    if (!result) throw new ConvexError('Experience not found');
    if (!result.added) return { path: result.path, added: false };
    const cap = APPEND_CAPS[args.list];
    const count =
      args.list === 'bullets' ? doc.experiences[args.experienceIndex!].bullets.length : doc[args.list].length;
    if (count >= cap) throw new ConvexError(`This list is full (${cap} items). Remove or merge one first.`);
    assertWithinLimits(result.content);
    const section = sectionOfPath(result.path);
    await ctx.db.patch(args.id, {
      [section]: result.content[section],
      userEditedPaths: sanitizeEditedPaths(markEdited(doc.userEditedPaths, result.path)),
      updatedAt: Date.now(),
    });
    return { path: result.path, added: true };
  },
});

/**
 * Copy a document, typically to tailor it to one job application. The copy is
 * a first-class document that remembers its origin. Free.
 */
export const duplicate = mutation({
  args: {
    id: v.id('resumeDocuments'),
    title: v.optional(v.string()),
    jobApplicationId: v.optional(v.id('jobApplications')),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuthenticatedUser(ctx);
    const doc = await requireOwnedDocument(ctx, userId, args.id);
    await requireOwnedJobApplication(ctx, userId, args.jobApplicationId);
    const now = Date.now();
    const title = args.title?.trim().slice(0, RESUME_DOCUMENT_LIMITS.title) || `${doc.title} (copia)`;
    const id = await ctx.db.insert('resumeDocuments', {
      userId,
      title,
      locale: doc.locale,
      ...resumeDocumentContentOf(doc),
      targetRole: doc.targetRole,
      careerLevel: doc.careerLevel,
      template: doc.template,
      sourceRoastId: doc.sourceRoastId,
      jobApplicationId: args.jobApplicationId ?? doc.jobApplicationId,
      parentDocumentId: doc.parentDocumentId ?? doc._id,
      userEditedPaths: doc.userEditedPaths,
      createdAt: now,
      updatedAt: now,
    });
    await afterFeatureRowInserted(ctx, 'resumeDocuments', userId);
    return id;
  },
});

/**
 * Delete a document on the owner's request. Variants keep their own copy and
 * become roots; delivered assists stay (they are the month's billing record)
 * but stop pointing at a row that no longer exists. Nothing else references a
 * document, so after this the only copy of the header PII is gone.
 */
export const remove = mutation({
  args: { id: v.id('resumeDocuments') },
  handler: async (ctx, { id }) => {
    const userId = await requireAuthenticatedUser(ctx);
    await requireOwnedDocument(ctx, userId, id);

    const variants = await ctx.db
      .query('resumeDocuments')
      .withIndex('by_parent', (q) => q.eq('parentDocumentId', id))
      .collect();
    for (const variant of variants) {
      await ctx.db.patch(variant._id, { parentDocumentId: undefined });
    }

    const assists = await ctx.db
      .query('resumeAssists')
      .withIndex('by_document', (q) => q.eq('documentId', id))
      .collect();
    for (const assist of assists) {
      await ctx.db.patch(assist._id, { documentId: undefined });
    }

    await ctx.db.delete(id);
    await countRow(ctx, 'resumeDocuments', -1, userId);
  },
});

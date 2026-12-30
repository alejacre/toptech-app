import { ConvexError, v } from 'convex/values';
import type { Doc, Id } from './_generated/dataModel';
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server';
import { requireAuthenticatedUser } from './lib/authHelpers';
import { isHttpUrl } from './lib/utils';
import {
  PERSONAL_DEFAULTS,
  TRACKED_MILESTONES,
  legacyKeyForType,
  trackableMilestoneTypeValidator,
  typeForLegacyKey,
  type TrackableMilestoneType,
} from './lib/milestoneTracking';
import { getActiveOrganizationMembership, isOrganizationActive, requireOrganizationRole } from './lib/organizationAuth';
import { B2B_READER_ROLES } from './lib/organizationRules';
import {
  legacyMilestoneKeyValidator,
  milestoneEvidenceTypeValidator,
  milestoneTypeValidator,
  type LegacyMilestoneKey,
  type MilestoneEvidenceType,
  type MilestoneProgressStatus,
  type MilestoneSource,
  type MilestoneType,
  type StoredMilestoneStatus,
} from './lib/milestoneValidators';

const studentMilestoneStatusValidator = v.union(v.literal('in_progress'), v.literal('completed'));
const adminMilestoneStatusValidator = v.union(v.literal('available'), v.literal('waived'));

const STUDENT_TRANSITIONS: Record<MilestoneProgressStatus, readonly StoredMilestoneStatus[]> = {
  locked: [],
  available: ['in_progress', 'completed'],
  in_progress: ['completed'],
  completed: [],
  waived: [],
};

const ADMIN_TRANSITIONS: Record<MilestoneProgressStatus, readonly StoredMilestoneStatus[]> = {
  locked: ['waived'],
  available: ['waived'],
  in_progress: ['waived'],
  completed: [],
  waived: ['available'],
};

type DbCtx = QueryCtx | MutationCtx;

type EnrollmentContext = {
  enrollment: Doc<'cohortEnrollments'>;
  cohort: Doc<'cohorts'>;
  organization: Doc<'organizations'>;
};

type ApplicableTemplate = {
  template: Doc<'milestoneTemplates'>;
  organizationName: string;
  cohortName?: string;
};

type EvidenceInput = {
  provided: boolean;
  type?: MilestoneEvidenceType;
  value?: string;
};

type StudentMilestoneStatus = 'in_progress' | 'completed';
type FeatureCompletionSource = Extract<MilestoneSource, 'student' | 'migration'>;

const FEATURE_BACKFILL_PAGE_SIZE = 25;

function assertTemplateDates(availableAt: number | undefined, dueAt: number | undefined): void {
  if (availableAt !== undefined && dueAt !== undefined && dueAt < availableAt) {
    throw new ConvexError('Milestone due date must be on or after its availability date');
  }
}

function normalizeSortOrder(sortOrder: number): number {
  if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 10_000) {
    throw new ConvexError('Milestone sort order must be an integer between 0 and 10000');
  }
  return sortOrder;
}

function normalizeTemplateKey(templateKey: string): string {
  const value = templateKey.trim().toLowerCase();
  if (value.length < 2 || value.length > 64 || !/^[a-z0-9]+(?:[-_][a-z0-9]+)*$/.test(value)) {
    throw new ConvexError('Milestone template key must be 2-64 lowercase letters, numbers, hyphens, or underscores');
  }
  return value;
}

function cleanTemplateTitle(title: string): string {
  const value = title.trim();
  if (value.length < 2 || value.length > 120) {
    throw new ConvexError('Milestone template title must be between 2 and 120 characters');
  }
  return value;
}

function normalizeEvidence({
  evidenceType,
  evidenceValue,
  evidenceNote,
}: {
  evidenceType?: MilestoneEvidenceType;
  evidenceValue?: string;
  evidenceNote?: string;
}): EvidenceInput {
  if (evidenceNote !== undefined && (evidenceType !== undefined || evidenceValue !== undefined)) {
    throw new ConvexError('Use either evidenceNote or evidenceType/evidenceValue');
  }

  if (evidenceNote !== undefined) {
    const note = evidenceNote.trim();
    if (!note) return { provided: false };
    if (note.length > 500) throw new ConvexError('Evidence note must be 500 characters or fewer');
    return { provided: true, type: 'note', value: note };
  }

  if (evidenceType === undefined && evidenceValue === undefined) return { provided: false };
  if (evidenceType === undefined || evidenceValue === undefined) {
    throw new ConvexError('Evidence type and value must be provided together');
  }

  const value = evidenceValue.trim();
  if (!value) throw new ConvexError('Evidence value cannot be empty');
  if (evidenceType === 'url') {
    if (value.length > 2_048) throw new ConvexError('Evidence URL must be 2048 characters or fewer');
    if (!isHttpUrl(value)) throw new ConvexError('Evidence URL must use http or https');
  } else if (value.length > 500) {
    throw new ConvexError('Evidence value must be 500 characters or fewer');
  }

  return { provided: true, type: evidenceType, value };
}

function evidenceFromRow(row: Doc<'userMilestones'> | undefined): {
  type?: MilestoneEvidenceType;
  value?: string;
} {
  return {
    type: row?.evidenceType ?? (row?.evidenceNote ? 'note' : undefined),
    value: row?.evidenceValue ?? row?.evidenceNote,
  };
}

function evidencePatch(evidence: EvidenceInput): {
  evidenceType?: MilestoneEvidenceType;
  evidenceValue?: string;
  evidenceNote?: string;
} {
  if (!evidence.provided) return {};
  return {
    evidenceType: evidence.type,
    evidenceValue: evidence.value,
    evidenceNote: evidence.type === 'note' ? evidence.value : undefined,
  };
}

function evidenceChanged(row: Doc<'userMilestones'>, evidence: EvidenceInput): boolean {
  if (!evidence.provided) return false;
  const current = evidenceFromRow(row);
  return current.type !== evidence.type || current.value !== evidence.value;
}

function rowStatus(
  row: Doc<'userMilestones'> | undefined,
  availableAt: number | undefined,
  now: number,
): MilestoneProgressStatus {
  if (row && row.status !== 'available') return row.status;
  return availableAt !== undefined && availableAt > now ? 'locked' : 'available';
}

function isOverdue(status: MilestoneProgressStatus, dueAt: number | undefined, now: number): boolean {
  return dueAt !== undefined && dueAt < now && !['completed', 'waived'].includes(status);
}

function chooseLatest(
  current: Doc<'userMilestones'> | undefined,
  candidate: Doc<'userMilestones'>,
): Doc<'userMilestones'> {
  if (!current || candidate.updatedAt > current.updatedAt) return candidate;
  return current;
}

function indexUserMilestones(rows: Doc<'userMilestones'>[]) {
  const byTemplate = new Map<Id<'milestoneTemplates'>, Doc<'userMilestones'>>();
  const legacyByKey = new Map<LegacyMilestoneKey, Doc<'userMilestones'>>();

  for (const row of rows) {
    if (row.templateId) {
      byTemplate.set(row.templateId, chooseLatest(byTemplate.get(row.templateId), row));
      continue;
    }
    if (row.key) {
      legacyByKey.set(row.key, chooseLatest(legacyByKey.get(row.key), row));
    }
  }

  return { byTemplate, legacyByKey };
}

async function getStudentEnrollmentContexts(ctx: DbCtx, userId: Id<'users'>): Promise<EnrollmentContext[]> {
  const enrollments = await ctx.db
    .query('cohortEnrollments')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .collect();
  const contexts: EnrollmentContext[] = [];

  for (const enrollment of enrollments) {
    if (!['active', 'completed'].includes(enrollment.status)) continue;
    const [cohort, organization, membership] = await Promise.all([
      ctx.db.get(enrollment.cohortId),
      ctx.db.get(enrollment.organizationId),
      getActiveOrganizationMembership(ctx, enrollment.organizationId, userId),
    ]);
    if (
      !cohort ||
      !organization ||
      cohort.organizationId !== enrollment.organizationId ||
      !isOrganizationActive(organization) ||
      membership?.role !== 'student'
    ) {
      continue;
    }
    contexts.push({ enrollment, cohort, organization });
  }

  return contexts;
}

function compareTemplates(a: ApplicableTemplate, b: ApplicableTemplate): number {
  if (a.template.sortOrder !== b.template.sortOrder) return a.template.sortOrder - b.template.sortOrder;
  if (a.template.dueAt !== b.template.dueAt) {
    return (a.template.dueAt ?? Number.MAX_SAFE_INTEGER) - (b.template.dueAt ?? Number.MAX_SAFE_INTEGER);
  }
  if (a.template.createdAt !== b.template.createdAt) return a.template.createdAt - b.template.createdAt;
  return a.template._id.localeCompare(b.template._id);
}

async function getApplicableTemplates(ctx: DbCtx, userId: Id<'users'>): Promise<ApplicableTemplate[]> {
  const contexts = await getStudentEnrollmentContexts(ctx, userId);
  const templatesByOrganization = new Map<Id<'organizations'>, Doc<'milestoneTemplates'>[]>();
  const applicable = new Map<Id<'milestoneTemplates'>, ApplicableTemplate>();

  for (const context of contexts) {
    let templates = templatesByOrganization.get(context.organization._id);
    if (!templates) {
      templates = await ctx.db
        .query('milestoneTemplates')
        .withIndex('by_organization_active', (q) =>
          q.eq('organizationId', context.organization._id).eq('isActive', true),
        )
        .collect();
      templatesByOrganization.set(context.organization._id, templates);
    }

    const cohortTemplates = templates.filter((template) => template.cohortId === context.cohort._id);
    const cohortKeys = new Set(cohortTemplates.map((template) => template.templateKey));
    const organizationTemplates = templates.filter(
      (template) => template.cohortId === undefined && !cohortKeys.has(template.templateKey),
    );

    for (const template of cohortTemplates) {
      applicable.set(template._id, {
        template,
        organizationName: context.organization.name,
        cohortName: context.cohort.name,
      });
    }
    for (const template of organizationTemplates) {
      applicable.set(template._id, {
        template,
        organizationName: context.organization.name,
      });
    }
  }

  return [...applicable.values()].sort(compareTemplates);
}

async function assertTemplateAppliesToEnrollment(
  ctx: DbCtx,
  template: Doc<'milestoneTemplates'>,
  enrollment: Doc<'cohortEnrollments'>,
): Promise<void> {
  const cohort = await ctx.db.get(enrollment.cohortId);
  if (!cohort || cohort.organizationId !== enrollment.organizationId) {
    throw new ConvexError('Milestone template is not assigned to this enrollment');
  }
  if (template.cohortId !== undefined) {
    if (template.cohortId !== enrollment.cohortId) {
      throw new ConvexError('Milestone template is not assigned to this enrollment');
    }
    return;
  }

  const cohortOverride = await ctx.db
    .query('milestoneTemplates')
    .withIndex('by_scope_key', (q) =>
      q
        .eq('organizationId', template.organizationId)
        .eq('cohortId', enrollment.cohortId)
        .eq('templateKey', template.templateKey),
    )
    .first();
  if (cohortOverride?.isActive) {
    throw new ConvexError('Milestone template is not assigned to this enrollment');
  }
}

function configuredProgressItem({
  definition,
  row,
  now,
}: {
  definition: ApplicableTemplate;
  row: Doc<'userMilestones'> | undefined;
  now: number;
}) {
  const { template, organizationName, cohortName } = definition;
  const status = rowStatus(row, template.availableAt, now);
  const evidence = evidenceFromRow(row);
  const key = legacyKeyForType(template.type);

  return {
    id: `template:${template._id}`,
    templateId: template._id,
    instanceId: row?._id,
    key,
    title: template.title,
    type: template.type,
    status,
    required: template.required,
    scope: template.cohortId ? ('cohort' as const) : ('organization' as const),
    organizationId: template.organizationId,
    organizationName,
    cohortId: template.cohortId,
    cohortName,
    source: row?.source ?? null,
    evidenceType: evidence.type,
    evidenceValue: evidence.value,
    evidenceNote: evidence.type === 'note' ? evidence.value : undefined,
    availableAt: template.availableAt,
    dueAt: template.dueAt,
    overdue: isOverdue(status, template.dueAt, now),
    startedAt: row?.startedAt,
    completedAt: row?.completedAt,
    waivedAt: row?.waivedAt,
    updatedAt: row?.updatedAt,
    persisted: Boolean(row),
    migratedFromLegacy: Boolean(row && row.templateId === undefined),
    sortOrder: template.sortOrder,
  };
}

function personalProgressItem({
  definition,
  row,
  now,
}: {
  definition: (typeof PERSONAL_DEFAULTS)[number];
  row: Doc<'userMilestones'> | undefined;
  now: number;
}) {
  const status = rowStatus(row, undefined, now);
  const evidence = evidenceFromRow(row);
  return {
    id: `personal:${definition.key}`,
    templateId: undefined,
    instanceId: row?._id,
    key: definition.key,
    title: undefined,
    type: definition.type,
    status,
    required: true,
    scope: 'personal' as const,
    organizationId: undefined,
    organizationName: undefined,
    cohortId: undefined,
    cohortName: undefined,
    source: row?.source ?? null,
    evidenceType: evidence.type,
    evidenceValue: evidence.value,
    evidenceNote: evidence.type === 'note' ? evidence.value : undefined,
    availableAt: undefined,
    dueAt: undefined,
    overdue: false,
    startedAt: row?.startedAt,
    completedAt: row?.completedAt,
    waivedAt: row?.waivedAt,
    updatedAt: row?.updatedAt,
    persisted: Boolean(row),
    migratedFromLegacy: false,
    sortOrder: definition.sortOrder,
  };
}

async function buildProgress(ctx: DbCtx, userId: Id<'users'>) {
  const now = Date.now();
  const [definitions, rows] = await Promise.all([
    getApplicableTemplates(ctx, userId),
    ctx.db
      .query('userMilestones')
      .withIndex('by_user', (q) => q.eq('userId', userId))
      .collect(),
  ]);
  const { byTemplate, legacyByKey } = indexUserMilestones(rows);
  const primaryTemplateByType = new Map<MilestoneType, Id<'milestoneTemplates'>>();
  for (const definition of definitions) {
    if (!primaryTemplateByType.has(definition.template.type)) {
      primaryTemplateByType.set(definition.template.type, definition.template._id);
    }
  }

  const configured = definitions.map((definition) => {
    const exact = byTemplate.get(definition.template._id);
    const key = legacyKeyForType(definition.template.type);
    const legacy =
      !exact && key && primaryTemplateByType.get(definition.template.type) === definition.template._id
        ? legacyByKey.get(key)
        : undefined;
    return configuredProgressItem({ definition, row: exact ?? legacy, now });
  });

  const configuredTypes = new Set(definitions.map((definition) => definition.template.type));
  const personal = PERSONAL_DEFAULTS.filter((definition) => !configuredTypes.has(definition.type)).map((definition) =>
    personalProgressItem({ definition, row: legacyByKey.get(definition.key), now }),
  );
  const milestones = [...configured, ...personal].sort(
    (a, b) =>
      a.sortOrder - b.sortOrder ||
      (a.dueAt ?? Number.MAX_SAFE_INTEGER) - (b.dueAt ?? Number.MAX_SAFE_INTEGER) ||
      a.id.localeCompare(b.id),
  );
  const completedCount = milestones.filter((item) => item.status === 'completed').length;
  const waivedCount = milestones.filter((item) => item.status === 'waived').length;
  const resolvedCount = completedCount + waivedCount;
  const required = milestones.filter((item) => item.required);
  const requiredResolvedCount = required.filter((item) => ['completed', 'waived'].includes(item.status)).length;

  return {
    milestones,
    completedCount,
    waivedCount,
    resolvedCount,
    totalCount: milestones.length,
    requiredCount: required.length,
    requiredResolvedCount,
    overdueCount: milestones.filter((item) => item.overdue).length,
    progressPercent: milestones.length > 0 ? Math.round((resolvedCount / milestones.length) * 100) : 0,
  };
}

async function recordAudit(
  ctx: MutationCtx,
  {
    row,
    actorUserId,
    actorRole,
    event,
    fromStatus,
    toStatus,
    source,
    evidenceType,
  }: {
    row: Doc<'userMilestones'>;
    actorUserId: Id<'users'>;
    actorRole: 'student' | 'org_admin';
    event: 'created' | 'transition' | 'evidence_updated';
    fromStatus?: MilestoneProgressStatus;
    toStatus: MilestoneProgressStatus;
    source: MilestoneSource;
    evidenceType?: MilestoneEvidenceType;
  },
): Promise<void> {
  await ctx.db.insert('milestoneAuditEvents', {
    userMilestoneId: row._id,
    templateId: row.templateId,
    userId: row.userId,
    organizationId: row.organizationId,
    cohortId: row.cohortId,
    actorUserId,
    actorRole,
    event,
    fromStatus,
    toStatus,
    source,
    evidenceType,
    at: Date.now(),
  });
}

function assertTransition(
  current: MilestoneProgressStatus,
  next: StoredMilestoneStatus,
  allowed: Record<MilestoneProgressStatus, readonly StoredMilestoneStatus[]>,
): void {
  if (current !== next && !allowed[current].includes(next)) {
    throw new ConvexError(`Invalid milestone transition: ${current} to ${next}`);
  }
}

async function createMilestoneRow(
  ctx: MutationCtx,
  {
    userId,
    actorUserId,
    actorRole,
    definition,
    legacyKey,
    base,
    status,
    source,
    evidence,
    fromStatus,
    completedAt,
  }: {
    userId: Id<'users'>;
    actorUserId: Id<'users'>;
    actorRole: 'student' | 'org_admin';
    definition?: ApplicableTemplate;
    legacyKey?: LegacyMilestoneKey;
    base?: Doc<'userMilestones'>;
    status: StoredMilestoneStatus;
    source: MilestoneSource;
    evidence: EvidenceInput;
    fromStatus: MilestoneProgressStatus;
    completedAt?: number;
  },
): Promise<Id<'userMilestones'>> {
  const now = Date.now();
  const transitionAt = completedAt ?? now;
  const type = definition?.template.type ?? (legacyKey ? typeForLegacyKey(legacyKey) : undefined);
  if (!type) throw new ConvexError('Milestone type is required');
  const baseEvidence = evidenceFromRow(base);
  const nextEvidence = evidence.provided ? evidence : { provided: false, ...baseEvidence };
  const storedEvidence: EvidenceInput = {
    provided: Boolean(nextEvidence.type && nextEvidence.value),
    type: nextEvidence.type,
    value: nextEvidence.value,
  };
  const rowId = await ctx.db.insert('userMilestones', {
    userId,
    key: legacyKey ?? legacyKeyForType(type),
    type,
    templateId: definition?.template._id,
    organizationId: definition?.template.organizationId,
    cohortId: definition?.template.cohortId,
    status,
    source,
    ...evidencePatch(storedEvidence),
    startedAt: base?.startedAt ?? (['in_progress', 'completed'].includes(status) ? transitionAt : undefined),
    completedAt: status === 'completed' ? (base?.completedAt ?? transitionAt) : undefined,
    waivedAt: status === 'waived' ? now : undefined,
    updatedBy: actorUserId,
    createdAt: now,
    updatedAt: now,
  });
  const row = await ctx.db.get(rowId);
  if (!row) throw new ConvexError('Failed to create milestone');
  await recordAudit(ctx, {
    row,
    actorUserId,
    actorRole,
    event: 'created',
    fromStatus,
    toStatus: status,
    source,
    evidenceType: nextEvidence.type,
  });
  return rowId;
}

async function patchMilestoneRow(
  ctx: MutationCtx,
  {
    row,
    actorUserId,
    actorRole,
    status,
    source,
    evidence,
    completedAt,
  }: {
    row: Doc<'userMilestones'>;
    actorUserId: Id<'users'>;
    actorRole: 'student' | 'org_admin';
    status: StoredMilestoneStatus;
    source: MilestoneSource;
    evidence: EvidenceInput;
    completedAt?: number;
  },
): Promise<Id<'userMilestones'>> {
  const statusChanged = row.status !== status;
  const hasEvidenceChange = evidenceChanged(row, evidence);
  if (!statusChanged && !hasEvidenceChange) return row._id;

  const now = Date.now();
  const transitionAt = completedAt ?? now;
  const shouldBackdateStart =
    statusChanged && status === 'completed' && completedAt !== undefined && (row.startedAt ?? Infinity) > completedAt;
  await ctx.db.patch(row._id, {
    ...(statusChanged && { status }),
    ...(statusChanged &&
      ['in_progress', 'completed'].includes(status) &&
      row.startedAt === undefined && { startedAt: transitionAt }),
    ...(shouldBackdateStart && { startedAt: completedAt }),
    ...(statusChanged && status === 'completed' && { completedAt: row.completedAt ?? transitionAt }),
    ...(statusChanged && status === 'waived' && { waivedAt: now }),
    ...(statusChanged && status === 'available' && { waivedAt: undefined }),
    ...(hasEvidenceChange && evidencePatch(evidence)),
    source,
    updatedBy: actorUserId,
    updatedAt: now,
  });
  const updated = await ctx.db.get(row._id);
  if (!updated) throw new ConvexError('Failed to update milestone');
  await recordAudit(ctx, {
    row: updated,
    actorUserId,
    actorRole,
    event: statusChanged ? 'transition' : 'evidence_updated',
    fromStatus: row.status,
    toStatus: status,
    source,
    evidenceType: updated.evidenceType,
  });
  return row._id;
}

async function updateConfiguredMilestone(
  ctx: MutationCtx,
  {
    userId,
    definitions,
    definition,
    status,
    evidence,
    source,
    completedAt,
  }: {
    userId: Id<'users'>;
    definitions: ApplicableTemplate[];
    definition: ApplicableTemplate;
    status: StudentMilestoneStatus;
    evidence: EvidenceInput;
    source: FeatureCompletionSource;
    completedAt?: number;
  },
): Promise<Id<'userMilestones'>> {
  const rows = await ctx.db
    .query('userMilestones')
    .withIndex('by_user', (q) => q.eq('userId', userId))
    .collect();
  const { byTemplate, legacyByKey } = indexUserMilestones(rows);
  const existing = byTemplate.get(definition.template._id);
  const firstOfType = definitions.find((candidate) => candidate.template.type === definition.template.type);
  const legacyKey = legacyKeyForType(definition.template.type);
  const legacy =
    !existing && firstOfType?.template._id === definition.template._id && legacyKey
      ? legacyByKey.get(legacyKey)
      : undefined;
  const current = rowStatus(existing ?? legacy, definition.template.availableAt, Date.now());
  assertTransition(current, status, STUDENT_TRANSITIONS);

  if (existing) {
    return patchMilestoneRow(ctx, {
      row: existing,
      actorUserId: userId,
      actorRole: 'student',
      status,
      source,
      evidence,
      completedAt,
    });
  }
  return createMilestoneRow(ctx, {
    userId,
    actorUserId: userId,
    actorRole: 'student',
    definition,
    base: legacy,
    status,
    source: legacy ? 'migration' : source,
    evidence,
    fromStatus: current,
    completedAt,
  });
}

async function updatePersonalMilestone(
  ctx: MutationCtx,
  {
    userId,
    legacyKey,
    status,
    evidence,
    source,
    completedAt,
  }: {
    userId: Id<'users'>;
    legacyKey: LegacyMilestoneKey;
    status: StudentMilestoneStatus;
    evidence: EvidenceInput;
    source: MilestoneSource;
    completedAt?: number;
  },
): Promise<Id<'userMilestones'>> {
  const rows = await ctx.db
    .query('userMilestones')
    .withIndex('by_user_key', (q) => q.eq('userId', userId).eq('key', legacyKey))
    .collect();
  const existing = rows.filter((row) => row.templateId === undefined).reduce(chooseLatest, undefined);
  const current = rowStatus(existing, undefined, Date.now());
  assertTransition(current, status, STUDENT_TRANSITIONS);

  if (existing) {
    return patchMilestoneRow(ctx, {
      row: existing,
      actorUserId: userId,
      actorRole: 'student',
      status,
      source,
      evidence,
      completedAt,
    });
  }
  return createMilestoneRow(ctx, {
    userId,
    actorUserId: userId,
    actorRole: 'student',
    legacyKey,
    status,
    source,
    evidence,
    fromStatus: current,
    completedAt,
  });
}

/** Configure one program default or cohort override. Identical retries are no-ops. */
export const configureTemplate = mutation({
  args: {
    organizationId: v.id('organizations'),
    cohortId: v.optional(v.id('cohorts')),
    templateKey: v.string(),
    title: v.string(),
    type: milestoneTypeValidator,
    required: v.boolean(),
    availableAt: v.optional(v.number()),
    dueAt: v.optional(v.number()),
    sortOrder: v.number(),
    isActive: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const { userId, organization } = await requireOrganizationRole(ctx, args.organizationId, ['org_admin']);
    if (!isOrganizationActive(organization)) throw new ConvexError('Organization is archived');
    if (args.cohortId) {
      const cohort = await ctx.db.get(args.cohortId);
      if (!cohort || cohort.organizationId !== args.organizationId) {
        throw new ConvexError('Cohort does not belong to this organization');
      }
    }
    assertTemplateDates(args.availableAt, args.dueAt);
    const templateKey = normalizeTemplateKey(args.templateKey);
    const title = cleanTemplateTitle(args.title);
    const sortOrder = normalizeSortOrder(args.sortOrder);
    const existing = await ctx.db
      .query('milestoneTemplates')
      .withIndex('by_scope_key', (q) =>
        q.eq('organizationId', args.organizationId).eq('cohortId', args.cohortId).eq('templateKey', templateKey),
      )
      .first();
    const conflictingType = (
      await ctx.db
        .query('milestoneTemplates')
        .withIndex('by_organization', (q) => q.eq('organizationId', args.organizationId))
        .collect()
    ).find((template) => template.templateKey === templateKey && template.type !== args.type);
    if (conflictingType) {
      throw new ConvexError('Milestone template overrides must keep the same type');
    }
    const isActive = args.isActive ?? existing?.isActive ?? true;
    if (
      existing &&
      existing.title === title &&
      existing.required === args.required &&
      existing.availableAt === args.availableAt &&
      existing.dueAt === args.dueAt &&
      existing.sortOrder === sortOrder &&
      existing.isActive === isActive
    ) {
      return existing._id;
    }

    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, {
        title,
        required: args.required,
        availableAt: args.availableAt,
        dueAt: args.dueAt,
        sortOrder,
        isActive,
        updatedBy: userId,
        updatedAt: now,
      });
      return existing._id;
    }

    return ctx.db.insert('milestoneTemplates', {
      organizationId: args.organizationId,
      cohortId: args.cohortId,
      templateKey,
      title,
      type: args.type,
      required: args.required,
      availableAt: args.availableAt,
      dueAt: args.dueAt,
      sortOrder,
      isActive,
      createdBy: userId,
      updatedBy: userId,
      createdAt: now,
      updatedAt: now,
    });
  },
});

/** Tenant-scoped template configuration. This never includes student progress. */
export const listTemplates = query({
  args: { organizationId: v.id('organizations') },
  handler: async (ctx, { organizationId }) => {
    await requireOrganizationRole(ctx, organizationId, B2B_READER_ROLES);
    const templates = await ctx.db
      .query('milestoneTemplates')
      .withIndex('by_organization', (q) => q.eq('organizationId', organizationId))
      .collect();
    const cohortNames = new Map<Id<'cohorts'>, string>();
    for (const template of templates) {
      if (!template.cohortId || cohortNames.has(template.cohortId)) continue;
      const cohort = await ctx.db.get(template.cohortId);
      if (cohort?.organizationId === organizationId) cohortNames.set(cohort._id, cohort.name);
    }
    return templates
      .map((template) => ({
        ...template,
        cohortName: template.cohortId ? cohortNames.get(template.cohortId) : undefined,
      }))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt);
  },
});

/** Read only the caller's personal and program milestone progress. */
export const getMyProgress = query({
  args: {},
  handler: async (ctx) => {
    const userId = await requireAuthenticatedUser(ctx);
    return buildProgress(ctx, userId);
  },
});

/** Start one of the caller's own milestones or explicitly complete a certification. */
export const updateMine = mutation({
  args: {
    templateId: v.optional(v.id('milestoneTemplates')),
    key: v.optional(legacyMilestoneKeyValidator),
    status: studentMilestoneStatusValidator,
    evidenceType: v.optional(milestoneEvidenceTypeValidator),
    evidenceValue: v.optional(v.string()),
    evidenceNote: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuthenticatedUser(ctx);
    if ((args.templateId === undefined) === (args.key === undefined)) {
      throw new ConvexError('Exactly one milestone target is required');
    }
    const evidence = normalizeEvidence(args);
    const definitions = await getApplicableTemplates(ctx, userId);

    if (args.key) {
      const legacyKey = args.key;
      const assignedDefinition = definitions.find(
        (candidate) => candidate.template.type === typeForLegacyKey(legacyKey),
      );
      if (assignedDefinition) {
        return updateConfiguredMilestone(ctx, {
          userId,
          definitions,
          definition: assignedDefinition,
          status: args.status,
          evidence,
          source: 'student',
        });
      }
      return updatePersonalMilestone(ctx, {
        userId,
        legacyKey,
        status: args.status,
        source: 'manual',
        evidence,
      });
    }

    const definition = definitions.find((candidate) => candidate.template._id === args.templateId);
    if (!definition) throw new ConvexError('Milestone template is not assigned to this student');
    return updateConfiguredMilestone(ctx, {
      userId,
      definitions,
      definition,
      status: args.status,
      evidence,
      source: 'student',
    });
  },
});

async function completeMilestoneForFeatureUse(
  ctx: MutationCtx,
  {
    userId,
    type,
    source,
    completedAt,
  }: {
    userId: Id<'users'>;
    type: TrackableMilestoneType;
    source: FeatureCompletionSource;
    completedAt?: number;
  },
): Promise<Id<'userMilestones'> | null> {
  const progress = await buildProgress(ctx, userId);
  const target = progress.milestones.find((milestone) => milestone.type === type);
  if (!target || !['available', 'in_progress'].includes(target.status)) {
    return target?.instanceId ?? null;
  }

  const evidence = { provided: false };
  if (target.templateId) {
    const definitions = await getApplicableTemplates(ctx, userId);
    const definition = definitions.find((candidate) => candidate.template._id === target.templateId);
    if (!definition) return null;
    return updateConfiguredMilestone(ctx, {
      userId,
      definitions,
      definition,
      status: 'completed',
      evidence,
      source,
      completedAt,
    });
  }

  const legacyKey = legacyKeyForType(type);
  if (!legacyKey) return null;
  return updatePersonalMilestone(ctx, {
    userId,
    legacyKey,
    status: 'completed',
    evidence,
    source,
    completedAt,
  });
}

async function firstFeatureResultAt(
  ctx: MutationCtx,
  userId: Id<'users'>,
  type: TrackableMilestoneType,
): Promise<number | undefined> {
  const first = await ctx.db
    .query(TRACKED_MILESTONES[type].featureTable)
    .withIndex('by_user_created', (q) => q.eq('userId', userId))
    .first();
  return first?.createdAt;
}

/**
 * Complete the primary CV or LinkedIn milestone after its canonical result is
 * persisted. Locked and waived program milestones remain under program control.
 */
export const completeForFeatureUse = internalMutation({
  args: {
    userId: v.id('users'),
    type: trackableMilestoneTypeValidator,
  },
  handler: (ctx, { userId, type }) =>
    completeMilestoneForFeatureUse(ctx, {
      userId,
      type,
      source: 'student',
    }),
});

/**
 * Backfill durable milestone state for users who completed CV or LinkedIn
 * analyses before automatic tracking existed. Run each feature page by page,
 * inspect with dryRun first, and reuse continueCursor until isDone is true.
 */
export const backfillFeatureMilestones = internalMutation({
  args: {
    type: trackableMilestoneTypeValidator,
    cursor: v.optional(v.string()),
    dryRun: v.optional(v.boolean()),
  },
  returns: v.object({
    continueCursor: v.string(),
    isDone: v.boolean(),
    dryRun: v.boolean(),
    scannedResults: v.number(),
    distinctUsers: v.number(),
    eligible: v.number(),
    completed: v.number(),
    alreadyCompleted: v.number(),
    skipped: v.number(),
    missingUsers: v.number(),
  }),
  handler: async (ctx, { type, cursor, dryRun = true }) => {
    const page = await ctx.db
      .query(TRACKED_MILESTONES[type].featureTable)
      .paginate({ cursor: cursor ?? null, numItems: FEATURE_BACKFILL_PAGE_SIZE });
    const userIds = new Map<string, Id<'users'>>();
    for (const result of page.page) {
      userIds.set(result.userId.toString(), result.userId);
    }

    let eligible = 0;
    let completed = 0;
    let alreadyCompleted = 0;
    let skipped = 0;
    let missingUsers = 0;

    for (const userId of userIds.values()) {
      if (!(await ctx.db.get(userId))) {
        missingUsers++;
        continue;
      }
      const progress = await buildProgress(ctx, userId);
      const target = progress.milestones.find((milestone) => milestone.type === type);
      if (!target || !['available', 'in_progress', 'completed'].includes(target.status)) {
        skipped++;
        continue;
      }
      if (target.status === 'completed') {
        alreadyCompleted++;
        continue;
      }

      eligible++;
      if (dryRun) continue;
      const milestoneId = await completeMilestoneForFeatureUse(ctx, {
        userId,
        type,
        source: 'migration',
        completedAt: await firstFeatureResultAt(ctx, userId, type),
      });
      if (milestoneId) completed++;
      else skipped++;
    }

    return {
      continueCursor: page.continueCursor,
      isDone: page.isDone,
      dryRun,
      scannedResults: page.page.length,
      distinctUsers: userIds.size,
      eligible,
      completed,
      alreadyCompleted,
      skipped,
      missingUsers,
    };
  },
});

/**
 * Grant or withdraw a waiver for one enrolled student. Organization staff still
 * have no query that lists student milestone progress; coordinator is denied.
 */
export const setWaiverForEnrollment = mutation({
  args: {
    templateId: v.id('milestoneTemplates'),
    enrollmentId: v.id('cohortEnrollments'),
    status: adminMilestoneStatusValidator,
    reason: v.optional(v.string()),
  },
  handler: async (ctx, { templateId, enrollmentId, status, reason }) => {
    const template = await ctx.db.get(templateId);
    if (!template || !template.isActive) throw new ConvexError('Milestone template not found');
    const { userId: actorUserId, organization } = await requireOrganizationRole(ctx, template.organizationId, [
      'org_admin',
    ]);
    if (!isOrganizationActive(organization)) throw new ConvexError('Organization is archived');
    const enrollment = await ctx.db.get(enrollmentId);
    if (
      !enrollment ||
      !enrollment.userId ||
      !['active', 'completed'].includes(enrollment.status) ||
      enrollment.organizationId !== template.organizationId
    ) {
      throw new ConvexError('Milestone template is not assigned to this enrollment');
    }
    await assertTemplateAppliesToEnrollment(ctx, template, enrollment);
    const studentUserId = enrollment.userId;
    const membership = await getActiveOrganizationMembership(ctx, template.organizationId, studentUserId);
    if (membership?.role !== 'student') throw new ConvexError('Student membership is not active');

    const definitions = await getApplicableTemplates(ctx, studentUserId);
    const definition = definitions.find((candidate) => candidate.template._id === templateId);
    if (!definition) throw new ConvexError('Milestone template is overridden or not assigned');
    const rows = await ctx.db
      .query('userMilestones')
      .withIndex('by_user', (q) => q.eq('userId', studentUserId))
      .collect();
    const { byTemplate, legacyByKey } = indexUserMilestones(rows);
    const existing = byTemplate.get(templateId);
    const firstOfType = definitions.find((candidate) => candidate.template.type === template.type);
    const legacyKey = legacyKeyForType(template.type);
    const legacy =
      !existing && firstOfType?.template._id === templateId && legacyKey ? legacyByKey.get(legacyKey) : undefined;
    const current = rowStatus(existing ?? legacy, template.availableAt, Date.now());
    assertTransition(current, status, ADMIN_TRANSITIONS);

    const evidence = normalizeEvidence({ evidenceNote: reason });
    if (!existing && status === 'available' && !legacy) return null;
    if (existing) {
      return patchMilestoneRow(ctx, {
        row: existing,
        actorUserId,
        actorRole: 'org_admin',
        status,
        source: 'org_admin',
        evidence,
      });
    }
    return createMilestoneRow(ctx, {
      userId: studentUserId,
      actorUserId,
      actorRole: 'org_admin',
      definition,
      base: legacy,
      status,
      source: 'org_admin',
      evidence,
      fromStatus: current,
    });
  },
});

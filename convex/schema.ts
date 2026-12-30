import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import {
  careerDiagnosticAnswersValidator,
  careerDiagnosticClassificationValidator,
  careerDiagnosticLeadStatusValidator,
  careerDiagnosticNextStepValidator,
  careerDiagnosticOriginValidator,
  careerDiagnosticSecondBrakeValidator,
  careerDiagnosticSegmentValidator,
} from './lib/careerDiagnostic';
import { clickIdTypeValidator } from './lib/acquisition';
import { aiJobPersistContextValidator, mockInterviewQuestionTypeValidator } from './lib/aiJobPersistContext';
import { funnelStepValidator } from './lib/funnel';
import {
  jobApplicationChannelValidator,
  jobApplicationClosedByValidator,
  jobApplicationContactValidator,
} from './lib/jobApplicationValidation';
import { selfMapDiscardedValidator, selfMapPreferencesValidator, selfMapRoleValidator } from './lib/selfMapValidators';
import {
  atsProviderValidator,
  dailyOfferDiscardReasonValidator,
  dailyOfferStatusValidator,
  postingWorkModeValidator,
} from './lib/dailyOffers/validators';
import { authTables } from '@convex-dev/auth/server';
import { billingEventSummaryValidator } from './lib/billingEventSummary';
import { subscriptionSource } from './lib/marketingConsent';
import { legacyConsentValidator } from './lib/newsletterAudience';
import { editionAudienceValidator } from './lib/campaignAudience';
import { plainContentValidator } from './lib/plainEmail';
import {
  voiceEndReasonValidator,
  voiceInterviewAnalysisOutputValidator,
  voiceInterviewLanguageValidator,
  voiceInterviewTypeValidator,
  voiceCoachTipValidator,
  voiceCvSourceValidator,
  voiceTranscriptTurnValidator,
  voiceUsageValidator,
} from './lib/voiceInterviewValidators';
import {
  paidPlanCodeValidator,
  billingStatusValidator,
  purchaseConfirmationArgValidator,
  purchaseConfirmationLocaleValidator,
  purchaseConfirmationPlanCodeValidator,
  salaryJobContextValidator,
  storedSalaryFormDataValidator,
} from './lib/validators';
import {
  cohortStatusValidator,
  enrollmentStatusValidator,
  invitationEmailStatusValidator,
  organizationRoleValidator,
  organizationStatusValidator,
  membershipStatusValidator,
} from './lib/organizationValidators';
import {
  legacyMilestoneKeyValidator,
  milestoneAuditActorRoleValidator,
  milestoneAuditEventValidator,
  milestoneEvidenceTypeValidator,
  milestoneProgressStatusValidator,
  milestoneSourceValidator,
  milestoneTypeValidator,
  storedMilestoneStatusValidator,
} from './lib/milestoneValidators';
import {
  resumeDocumentContentFields,
  resumeDocumentSettingsFields,
  resumeMaterialFormatValidator,
  resumeAssistKindValidator,
  resumeJobContextValidator,
} from './lib/resumeDocumentValidators';
import {
  institutionalReaderRoleValidator,
  organizationProgressConsentEventActionValidator,
  organizationProgressConsentStatusValidator,
  organizationProgressScopeValidator,
} from './lib/organizationProgressValidators';

export default defineSchema({
  ...authTables,
  // Fresh definitions avoid mutating Auth's shared tables on module reload.
  // Preserve Auth 0.0.99's indexes alongside the bounded maintenance scans.
  authSessions: defineTable(authTables.authSessions.validator)
    .index('userId', ['userId'])
    .index('by_expirationTime', ['expirationTime']),
  authRefreshTokens: defineTable(authTables.authRefreshTokens.validator)
    .index('sessionId', ['sessionId'])
    .index('sessionIdAndParentRefreshTokenId', ['sessionId', 'parentRefreshTokenId'])
    .index('by_expirationTime', ['expirationTime']),
  authVerificationCodes: defineTable(authTables.authVerificationCodes.validator)
    .index('accountId', ['accountId'])
    .index('code', ['code'])
    .index('by_expirationTime', ['expirationTime']),
  authVerifiers: defineTable(authTables.authVerifiers.validator)
    .index('signature', ['signature'])
    .index('by_sessionId', ['sessionId']),

  /**
   * Users table - overrides authTables.users with custom fields.
   * Stores registered users identified by email.
   */
  users: defineTable({
    // Fields from authTables
    name: v.optional(v.string()),
    image: v.optional(v.string()),
    email: v.optional(v.string()),
    normalizedEmail: v.optional(v.string()),
    // canonicalEmail(email ?? normalizedEmail ?? ''), kept on every row
    // (collision rows included) so canonical lookups use an index. Rows
    // written before it existed are filled by
    // dataMaintenance.backfillCanonicalEmailKeys.
    canonicalEmailKey: v.optional(v.string()),
    // True from a password sign-up until its OTP is verified; such rows are
    // left out of the `users` count and the signup_completed funnel step.
    signupPendingVerification: v.optional(v.boolean()),
    emailVerificationTime: v.optional(v.number()),
    phone: v.optional(v.string()),
    phoneVerificationTime: v.optional(v.number()),
    isAnonymous: v.optional(v.boolean()),
    // Custom fields
    isAdmin: v.optional(v.boolean()),
    // Non-admin MCP role for the admin MCP server (src/lib/mcp/roles.ts). 'admin'
    // is derived from isAdmin, so it is intentionally NOT a value here.
    mcpRole: v.optional(v.union(v.literal('marketing'), v.literal('support'), v.literal('finance'))),
    isTester: v.optional(v.boolean()),
    testerActivatedAt: v.optional(v.number()),
    currentSalary: v.optional(v.number()),
    profileImageId: v.optional(v.id('_storage')),
    skippedOnboarding: v.optional(v.boolean()),
    createdAt: v.optional(v.number()),
    // When the sign-up completed: the verified insert, the OTP of a password
    // sign-up, or a verified provider linking a pending row. Rows from before
    // it existed fall back to createdAt / _creationTime (no backfill). Its
    // presence also marks a row written by code that stamps onboardedAt.
    signupCompletedAt: v.optional(v.number()),
    // When the first onboarding profile was written (writeOnboardingProfile),
    // so stats need not read the large userProfiles row. Older rows have none.
    onboardedAt: v.optional(v.number()),
    // Set when the user asked to delete the account; the erasure removes the row.
    deletionRequestedAt: v.optional(v.number()),
  })
    .index('email', ['email'])
    .index('normalizedEmail', ['normalizedEmail'])
    .index('by_canonicalEmailKey', ['canonicalEmailKey'])
    .index('by_isAdmin', ['isAdmin']),

  /**
   * First-touch acquisition: the campaign a new account arrived from. Written
   * once per user by `acquisition.recordFirstTouch`, only for visitors who
   * accepted analytics cookies. Holds campaign labels, the referring host and
   * the landing path; never a full URL, query string or click-ID value.
   */
  userAcquisition: defineTable({
    userId: v.id('users'),
    source: v.optional(v.string()),
    medium: v.optional(v.string()),
    campaign: v.optional(v.string()),
    content: v.optional(v.string()),
    term: v.optional(v.string()),
    // Which ad click ID was present (e.g. 'gclid'); the ID itself is not kept.
    clickIdType: v.optional(clickIdTypeValidator),
    referrerHost: v.optional(v.string()),
    landingPath: v.optional(v.string()),
    capturedAt: v.number(),
    recordedAt: v.number(),
  })
    .index('by_user', ['userId'])
    .index('by_recordedAt', ['recordedAt']),

  /**
   * B2B tenant boundary. Product data remains user-owned; organization access
   * is introduced separately and must be granted explicitly in future work.
   */
  organizations: defineTable({
    name: v.string(),
    slug: v.string(),
    // Optional only for rows created before this tenant foundation. New writes
    // always set both fields; auth helpers fall back to createdBy/isActive.
    status: v.optional(organizationStatusValidator),
    ownerUserId: v.optional(v.id('users')),
    isActive: v.optional(v.boolean()),
    planCode: v.optional(v.string()),
    seatLimit: v.optional(v.number()),
    createdBy: v.id('users'),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_slug', ['slug'])
    .index('by_owner', ['ownerUserId'])
    .index('by_createdBy', ['createdBy']),

  /**
   * Organization access. Invitations are stored by normalized email and become
   * usable only after the matching authenticated account accepts them.
   */
  organizationMemberships: defineTable({
    organizationId: v.id('organizations'),
    email: v.string(),
    userId: v.optional(v.id('users')),
    role: organizationRoleValidator,
    status: membershipStatusValidator,
    invitedBy: v.id('users'),
    invitedAt: v.number(),
    expiresAt: v.optional(v.number()),
    acceptedAt: v.optional(v.number()),
    invitationEmailStatus: v.optional(invitationEmailStatusValidator),
    invitationEmailAttempt: v.optional(v.number()),
    invitationEmailClaimedAt: v.optional(v.number()),
    invitationEmailLastAttemptAt: v.optional(v.number()),
    invitationEmailSentAt: v.optional(v.number()),
    invitationEmailProviderId: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index('by_organization', ['organizationId'])
    .index('by_organization_status', ['organizationId', 'status'])
    .index('by_organization_user', ['organizationId', 'userId'])
    .index('by_organization_email', ['organizationId', 'email'])
    .index('by_user', ['userId'])
    .index('by_email_status', ['email', 'status']),

  /**
   * A program group within one organization. Cohorts never span tenants.
   */
  cohorts: defineTable({
    organizationId: v.id('organizations'),
    name: v.string(),
    status: cohortStatusValidator,
    startsAt: v.optional(v.number()),
    endsAt: v.optional(v.number()),
    createdBy: v.id('users'),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index('by_organization', ['organizationId']),

  /**
   * Student-to-cohort association. organizationId is deliberately duplicated
   * so handlers can assert the tenant boundary without trusting a client join.
   */
  cohortEnrollments: defineTable({
    organizationId: v.id('organizations'),
    cohortId: v.id('cohorts'),
    email: v.string(),
    userId: v.optional(v.id('users')),
    status: enrollmentStatusValidator,
    invitedBy: v.id('users'),
    invitedAt: v.number(),
    expiresAt: v.optional(v.number()),
    enrolledAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index('by_cohort', ['cohortId'])
    .index('by_cohort_status', ['cohortId', 'status'])
    .index('by_cohort_user', ['cohortId', 'userId'])
    .index('by_cohort_email', ['cohortId', 'email'])
    .index('by_organization_user', ['organizationId', 'userId'])
    .index('by_organization_email', ['organizationId', 'email'])
    .index('by_user', ['userId'])
    .index('by_email', ['email']),

  /**
   * Organization-level program defaults and optional cohort overrides for
   * student deliverables. A cohort template replaces the organization template
   * with the same templateKey for students enrolled in that cohort.
   */
  milestoneTemplates: defineTable({
    organizationId: v.id('organizations'),
    cohortId: v.optional(v.id('cohorts')),
    templateKey: v.string(),
    title: v.string(),
    type: milestoneTypeValidator,
    required: v.boolean(),
    availableAt: v.optional(v.number()),
    dueAt: v.optional(v.number()),
    sortOrder: v.number(),
    isActive: v.boolean(),
    createdBy: v.id('users'),
    updatedBy: v.id('users'),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_organization', ['organizationId'])
    .index('by_organization_active', ['organizationId', 'isActive'])
    .index('by_scope_key', ['organizationId', 'cohortId', 'templateKey']),

  /**
   * Current consent state for one user, organization, and policy version.
   * Organization progress stays private unless a granted row exists for the
   * current server-defined version and every requested scope.
   */
  organizationProgressConsents: defineTable({
    userId: v.id('users'),
    organizationId: v.id('organizations'),
    policyVersion: v.string(),
    scopes: v.array(organizationProgressScopeValidator),
    status: organizationProgressConsentStatusValidator,
    grantedAt: v.number(),
    revokedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_user', ['userId'])
    .index('by_user_status_grantedAt', ['userId', 'status', 'grantedAt'])
    .index('by_user_organization', ['userId', 'organizationId'])
    .index('by_user_organization_version', ['userId', 'organizationId', 'policyVersion'])
    .index('by_organization_user', ['organizationId', 'userId']),

  /**
   * Constant-time deny marker for "revoke all". A grant is effective only when
   * it was made after this timestamp.
   */
  organizationProgressPrivacyState: defineTable({
    userId: v.id('users'),
    revokedAllAt: v.number(),
    updatedAt: v.number(),
  }).index('by_user', ['userId']),

  /**
   * Append-only history for proving what the user granted or revoked and when.
   * Scope changes never erase the earlier consent state.
   */
  organizationProgressConsentEvents: defineTable({
    consentId: v.optional(v.id('organizationProgressConsents')),
    userId: v.id('users'),
    organizationId: v.optional(v.id('organizations')),
    policyVersion: v.string(),
    action: organizationProgressConsentEventActionValidator,
    scopes: v.array(organizationProgressScopeValidator),
    at: v.number(),
  })
    .index('by_user_at', ['userId', 'at'])
    .index('by_consent_at', ['consentId', 'at'])
    .index('by_user_organization', ['userId', 'organizationId']),

  /**
   * Minimal audit trail for successful institutional progress reads. It keeps
   * tenant-scoped IDs, role, scopes, version, and timestamp but no email,
   * names, source content, scores, company names, or free-form text.
   */
  organizationProgressReadAudit: defineTable({
    organizationId: v.id('organizations'),
    cohortId: v.id('cohorts'),
    studentUserId: v.id('users'),
    readerMembershipId: v.id('organizationMemberships'),
    readerUserId: v.id('users'),
    readerMembershipAcceptedAt: v.optional(v.number()),
    readerRole: institutionalReaderRoleValidator,
    policyVersion: v.string(),
    scopes: v.array(organizationProgressScopeValidator),
    at: v.number(),
  })
    .index('by_student_at', ['studentUserId', 'at'])
    .index('by_student_organization_at', ['studentUserId', 'organizationId', 'at'])
    .index('by_organization_at', ['organizationId', 'at']),

  /**
   * CV Roast analyses - AI-powered CV feedback with brutality levels.
   * Rate limited to 3 per email.
   */
  cvRoasts: defineTable({
    userId: v.id('users'),
    // Optional: the web UI always uploads a file, but the user MCP submits CV
    // text only (no _storage blob), so a roast can exist without a stored file.
    cvFileId: v.optional(v.id('_storage')),
    cvContent: v.string(),
    brutalityLevel: v.string(),
    targetRole: v.optional(v.string()),
    company: v.optional(v.string()),
    jobDescription: v.optional(v.string()),
    analysis: v.object({
      atsScore: v.object({
        score: v.number(),
        keywordsFound: v.array(v.string()),
        keywordsMissing: v.array(v.string()),
        formatIssues: v.array(v.string()),
      }),
      overallScore: v.number(),
      percentile: v.string(),
      sixSecondVerdict: v.string(),
      sections: v.array(
        v.object({
          name: v.string(),
          score: v.number(),
          current: v.optional(v.string()),
          verdict: v.string(),
          rewrite: v.optional(v.string()),
        }),
      ),
      hardTruths: v.array(v.string()),
      quickWins: v.array(
        v.object({
          title: v.optional(v.string()),
          action: v.string(),
          before: v.optional(v.string()),
          after: v.string(),
          impact: v.string(),
        }),
      ),
      recruiterPerspective: v.string(),
      methodologyScores: v.optional(
        v.object({
          atsCompatibility: v.number(),
          firstImpression: v.number(),
          contentAchievements: v.number(),
          professionalism: v.number(),
        }),
      ),
    }),
    title: v.optional(v.string()),
    // Free-plan partial result (src/lib/billing/free-preview.ts): the locked
    // part was never stored; this only says how much was cut.
    freePreview: v.optional(
      v.object({
        lockedCount: v.number(),
        lockedQuickWins: v.optional(v.array(v.number())),
        lockedSections: v.optional(v.array(v.number())),
      }),
    ),
    model: v.optional(v.string()),
    jobApplicationId: v.optional(v.id('jobApplications')),
    aiJobId: v.optional(v.id('aiJobs')),
    createdAt: v.number(),
  })
    .index('by_user', ['userId'])
    .index('by_user_created', ['userId', 'createdAt'])
    .index('by_jobApp', ['jobApplicationId']),

  /**
   * Generic AI background jobs - tracks async AI processing for all features.
   * Created by API routes, processed by generic Convex action.
   */
  aiJobs: defineTable({
    userId: v.id('users'),
    type: v.string(), // 'cvRoast' | 'salary' | 'linkedin' | 'mockInterview' | etc.
    status: v.union(v.literal('pending'), v.literal('processing'), v.literal('completed'), v.literal('failed')),
    // Pre-built AI params (built by API route, consumed by Convex action)
    systemPrompt: v.string(),
    userMessage: v.string(), // JSON-serialized content array
    // Set at create for a free-plan CV Roast or Brand Boost: completeJob cuts
    // the result to its free preview before anything is stored.
    freePreview: v.optional(v.boolean()),
    toolDefinition: v.string(), // JSON-serialized tool definition
    toolChoiceType: v.string(), // 'tool' | 'any'
    toolChoiceName: v.optional(v.string()), // tool name when toolChoiceType='tool'
    model: v.string(),
    fallbackModel: v.optional(v.string()),
    maxTokens: v.number(),
    temperature: v.number(),
    imageStorageIds: v.optional(v.array(v.id('_storage'))), // for linkedin screenshots
    // Structured salary input for lossless resume after reload/session expiry.
    salaryContext: v.optional(salaryJobContextValidator),
    // Resume assist bookkeeping; completeJob turns it into a resumeAssists row.
    resumeContext: v.optional(resumeJobContextValidator),
    /** On a `resumeQuestions` job: when the prepaid rewrite that follows it was delivered. */
    prepaidUsedAt: v.optional(v.number()),
    /** On a `resumeQuestions` job: the prepaid rewrite currently running, and how many were started. */
    prepaidInFlightJobId: v.optional(v.id('aiJobs')),
    prepaidAttempts: v.optional(v.number()),
    // Server-created context for asynchronous user-MCP jobs. Never returned by
    // the public status query; the MCP route reads it through an internal query.
    mcpContext: v.optional(v.string()),
    // Request fields completeJob needs to insert the feature row itself. Set by
    // the route, cleared on the first terminal write (see aiJobPersistContext).
    persistContext: v.optional(aiJobPersistContextValidator),
    // Id of the feature row completeJob inserted from this job's result.
    resultId: v.optional(v.string()),
    mcpResultId: v.optional(v.string()),
    mcpFinalizedAt: v.optional(v.number()),
    // Output
    result: v.optional(v.any()),
    modelUsed: v.optional(v.string()),
    error: v.optional(v.string()),
    // Log-safe reason for a `failed` status (validator names, violation ids and
    // field paths, one entry per rejected attempt). Never contains generated
    // career text; exists because Convex log history does not outlive a day.
    errorDetail: v.optional(v.string()),
    // What the job billed, summed over every provider call it made (retries and
    // failed attempts included), priced with the model registry. Absent on rows
    // that predate the ledger and on jobs the watchdog killed mid-call.
    inputTokens: v.optional(v.number()),
    outputTokens: v.optional(v.number()),
    costUsd: v.optional(v.number()),
    createdAt: v.number(),
    completedAt: v.optional(v.number()),
    // Indexed sensitive-payload retention lifecycle. Undefined is reserved for
    // legacy rows awaiting bounded classification by the retention sweep.
    payloadRetentionState: v.optional(v.union(v.literal('active'), v.literal('scheduled'), v.literal('complete'))),
    payloadRetentionAt: v.optional(v.number()),
  })
    .index('by_user', ['userId'])
    .index('by_user_type_status', ['userId', 'type', 'status'])
    .index('by_user_status_created', ['userId', 'status', 'createdAt'])
    // Range on createdAt so the stuck-job watchdog reads only jobs past its timeout.
    .index('by_status_created', ['status', 'createdAt'])
    .index('by_payloadRetentionState_retentionAt', ['payloadRetentionState', 'payloadRetentionAt']),

  /**
   * Salary analyses - market salary data with negotiation tips.
   * Rate limited to 3 per email.
   */
  salaryAnalyses: defineTable({
    userId: v.id('users'),
    formData: storedSalaryFormDataValidator,
    analysis: v.object({
      baseRange: v.object({ low: v.number(), median: v.number(), high: v.number() }),
      totalCompRange: v.object({ low: v.number(), high: v.number() }),
      byCompanyType: v.array(
        v.object({
          type: v.string(),
          baseRange: v.object({ low: v.number(), high: v.number() }),
          notes: v.string(),
        }),
      ),
      negotiationTips: v.array(v.string()),
      marketContext: v.string(),
      narrative: v.optional(v.string()),
      equityContext: v.optional(v.string()),
      disclaimer: v.optional(v.string()),
    }),
    title: v.optional(v.string()),
    model: v.optional(v.string()),
    jobApplicationId: v.optional(v.id('jobApplications')),
    createdAt: v.number(),
    aiJobId: v.optional(v.id('aiJobs')),
  })
    .index('by_user', ['userId'])
    .index('by_user_created', ['userId', 'createdAt'])
    .index('by_jobApp', ['jobApplicationId'])
    .index('by_aiJobId', ['aiJobId']),

  /**
   * Resource files - actual downloadable PDF resources stored in Convex.
   * Each resource has a file in storage and metadata for display.
   */
  resourceFiles: defineTable({
    slug: v.string(),
    title: v.string(),
    description: v.string(),
    longDescription: v.optional(v.string()),
    category: v.string(),
    fileId: v.id('_storage'),
    fileName: v.string(),
    features: v.optional(v.array(v.string())),
    /** Public copy of the download count, refreshed hourly; the exact one is in resourceDownloadCounts. */
    downloads: v.number(),
    hidden: v.optional(v.boolean()),
    createdAt: v.number(),
  })
    .index('by_slug', ['slug'])
    // Lets storage guards refuse a resource blob as a user upload (lib/uploadGuards.ts).
    .index('by_fileId', ['fileId']),

  /**
   * Resource download history - individual download records with email.
   * Tracks who downloaded which resource for lead generation.
   */
  /**
   * Exact download count of one resource (lib/resourceDownloadCounts.ts): kept
   * off resourceFiles so a download does not re-run the public catalogue query.
   */
  resourceDownloadCounts: defineTable({
    resourceId: v.id('resourceFiles'),
    downloads: v.number(),
  }).index('by_resource', ['resourceId']),

  resourceDownloads: defineTable({
    resourceSlug: v.string(),
    email: v.string(),
    createdAt: v.number(),
  }).index('by_email', ['email']),

  /**
   * LinkedIn profile reviews - AI analysis with scoring and suggestions.
   * Rate limited to 3 per email.
   */
  linkedinReviews: defineTable({
    userId: v.id('users'),
    hasScreenshot: v.optional(v.boolean()),
    profileData: v.object({
      headline: v.optional(v.string()),
      about: v.optional(v.string()),
      currentRole: v.optional(v.string()),
      currentCompany: v.optional(v.string()),
      skills: v.optional(v.string()),
      hasPhoto: v.boolean(),
      hasBanner: v.boolean(),
      targetRole: v.optional(v.string()),
    }),
    analysis: v.object({
      overallScore: v.number(),
      sevenSecondVerdict: v.string(),
      subscores: v.object({
        firstImpression: v.number(),
        recruiterAppeal: v.number(),
        keywordOptimization: v.number(),
      }),
      sections: v.array(
        v.object({
          name: v.string(),
          score: v.number(),
          current: v.optional(v.string()),
          goods: v.array(v.string()),
          issues: v.array(v.string()),
          suggestions: v.array(v.string()),
        }),
      ),
      keywordAnalysis: v.object({
        found: v.array(v.string()),
        missing: v.array(v.string()),
        tip: v.string(),
      }),
      headlineSuggestions: v.array(v.string()),
      quickWins: v.array(
        v.object({
          action: v.string(),
          time: v.string(),
          impact: v.string(),
        }),
      ),
      // NEW: Visual analysis (only when screenshot provided)
      visualAnalysis: v.optional(
        v.object({
          bannerScore: v.number(),
          bannerFeedback: v.string(),
          photoScore: v.number(),
          photoFeedback: v.string(),
          visualCoherence: v.number(),
          visualTip: v.string(),
        }),
      ),
      // NEW: Enhanced keyword density analysis
      keywordDensity: v.optional(
        v.object({
          roleKeywords: v.array(
            v.object({
              keyword: v.string(),
              count: v.number(),
              density: v.number(),
            }),
          ),
          industryKeywords: v.array(
            v.object({
              keyword: v.string(),
              count: v.number(),
              density: v.number(),
            }),
          ),
          overallDensityScore: v.number(),
          recommendations: v.array(v.string()),
        }),
      ),
      // NEW: Benchmark comparisons
      benchmarks: v.optional(
        v.object({
          // Strings are the current tool contract; numbers remain valid for
          // rows persisted by the legacy coercion path.
          vsIndustryAverage: v.union(
            v.number(),
            v.literal('below'),
            v.literal('average'),
            v.literal('above'),
            v.literal('top'),
          ),
          vsTopPerformers: v.union(
            v.number(),
            v.literal('far'),
            v.literal('gaps'),
            v.literal('competitive'),
            v.literal('top'),
          ),
          strengths: v.array(v.string()),
          gaps: v.array(v.string()),
        }),
      ),
      // NEW: Rewrites (headlines, about, experience)
      rewrites: v.optional(
        v.object({
          headlines: v.array(v.string()),
          about: v.string(),
          experience: v.array(
            v.object({
              role: v.string(),
              company: v.string(),
              rewrite: v.string(),
            }),
          ),
        }),
      ),
      networkingTips: v.optional(v.array(v.string())),
    }),
    title: v.optional(v.string()),
    // Free-plan partial result (src/lib/billing/free-preview.ts): the locked
    // part was never stored; this only says how much was cut.
    freePreview: v.optional(
      v.object({
        lockedCount: v.number(),
        lockedQuickWins: v.optional(v.array(v.number())),
        lockedSections: v.optional(v.array(v.number())),
      }),
    ),
    model: v.optional(v.string()),
    createdAt: v.number(),
    aiJobId: v.optional(v.id('aiJobs')),
  })
    .index('by_user', ['userId'])
    .index('by_user_created', ['userId', 'createdAt'])
    .index('by_aiJobId', ['aiJobId']),

  /**
   * Whitelisted emails - bypass rate limits.
   * Managed via admin panel (replaces env var).
   */
  whitelistedEmails: defineTable({
    email: v.string(),
    addedAt: v.number(),
    note: v.optional(v.string()),
  }).index('by_email', ['email']),

  /**
   * Newsletter subscribers - Career Drop waitlist.
   */
  newsletterSubscribers: defineTable({
    email: v.string(),
    subscribedAt: v.number(),
    // `pending` = requested but not confirmed (double opt-in). Only `active`
    // receives editions.
    status: v.union(v.literal('active'), v.literal('unsubscribed'), v.literal('pending')),
    confirmedAt: v.optional(v.number()),
    locale: v.optional(v.string()),
    // Consent proof (convex/lib/marketingConsent.ts); absent on older rows.
    source: v.optional(subscriptionSource),
    consentVersion: v.optional(v.string()),
    /** Latest career diagnostic segment of this email (convex/lib/newsletterAudience.ts). */
    diagnosticSegment: v.optional(careerDiagnosticSegmentValidator),
    /** Manual consent review of rows written before `source` existed. */
    legacyConsent: v.optional(legacyConsentValidator),
    /**
     * Latest unsubscribe (an upper bound on older rows: set when a request
     * finds the row unsubscribed). A confirmation token created before it is
     * refused.
     */
    unsubscribedAt: v.optional(v.number()),
    /**
     * Set by the Resend webhook on a hard bounce or a spam complaint: no edition
     * or automation is sent to this address any more (convex/resendWebhook.ts).
     */
    deliverySuppressedAt: v.optional(v.number()),
    deliverySuppressedReason: v.optional(
      v.union(v.literal('bounced'), v.literal('complained'), v.literal('suppressed')),
    ),
    /** The career diagnostic whose opt-in created and confirmed this subscription; its name may fill `{nombre}`. */
    diagnosticLeadId: v.optional(v.id('careerDiagnosticLeads')),
    /**
     * Marked by `newsletterCampaign.markCampaignInactive`: delivered some of
     * the given editions and opened or clicked none. Consent is untouched;
     * only editions with `audience.excludeCampaignInactive` leave the row out.
     */
    campaignInactiveAt: v.optional(v.number()),
  })
    .index('by_email', ['email'])
    .index('by_status', ['status'])
    .index('by_campaignInactiveAt', ['campaignInactiveAt']),

  /** Double opt-in tokens emailed on subscribe; single use, short-lived. */
  newsletterConfirmTokens: defineTable({
    email: v.string(),
    token: v.string(),
    locale: v.string(),
    source: v.optional(subscriptionSource),
    /** Consent wording version the request saw, copied to the row on confirmation. */
    consentVersion: v.optional(v.string()),
    /** The diagnostic that asked for this subscription, copied to the row on confirmation. */
    diagnosticLeadId: v.optional(v.id('careerDiagnosticLeads')),
    createdAt: v.number(),
    expiresAt: v.number(),
    used: v.boolean(),
  })
    .index('by_token', ['token'])
    .index('by_email', ['email'])
    .index('by_expiresAt', ['expiresAt']),

  /**
   * AI-generated cover letters.
   */
  coverLetters: defineTable({
    userId: v.id('users'),
    company: v.string(),
    role: v.string(),
    jobDescription: v.optional(v.string()),
    cvContent: v.optional(v.string()),
    tone: v.string(),
    locale: v.string(),
    letter: v.string(),
    keyMatches: v.array(v.string()),
    suggestions: v.array(v.string()),
    jobApplicationId: v.optional(v.id('jobApplications')),
    model: v.optional(v.string()),
    createdAt: v.number(),
    aiJobId: v.optional(v.id('aiJobs')),
  })
    .index('by_user', ['userId'])
    .index('by_user_created', ['userId', 'createdAt'])
    .index('by_jobApp', ['jobApplicationId'])
    .index('by_aiJobId', ['aiJobId']),

  /**
   * AI-generated resumes.
   */
  generatedResumes: defineTable({
    userId: v.id('users'),
    // New fields (roast-driven flow)
    roastId: v.optional(v.id('cvRoasts')),
    sections: v.optional(
      v.array(
        v.object({
          sectionName: v.string(),
          originalText: v.string(),
          improvedText: v.string(),
          tips: v.array(v.string()),
        }),
      ),
    ),
    // Legacy fields (kept optional for backward compat with old records)
    personalInfo: v.optional(
      v.object({
        name: v.string(),
        email: v.string(),
        phone: v.optional(v.string()),
        location: v.optional(v.string()),
        linkedin: v.optional(v.string()),
      }),
    ),
    experiences: v.optional(
      v.array(
        v.object({
          company: v.string(),
          role: v.string(),
          startDate: v.string(),
          endDate: v.optional(v.string()),
          description: v.optional(v.string()),
          bullets: v.array(v.string()),
        }),
      ),
    ),
    education: v.optional(
      v.array(
        v.object({
          school: v.string(),
          degree: v.string(),
          field: v.optional(v.string()),
          startDate: v.optional(v.string()),
          endDate: v.optional(v.string()),
        }),
      ),
    ),
    skills: v.optional(v.array(v.string())),
    extras: v.optional(
      v.object({
        languages: v.optional(v.array(v.string())),
        certifications: v.optional(v.array(v.string())),
        targetRole: v.optional(v.string()),
        other: v.optional(v.string()),
      }),
    ),
    generatedSummary: v.optional(v.string()),
    improvedBullets: v.optional(v.array(v.array(v.string()))),
    atsKeywords: v.array(v.string()),
    improvementNotes: v.optional(v.array(v.string())),
    locale: v.string(),
    modelUsed: v.optional(v.string()),
    jobApplicationId: v.optional(v.id('jobApplications')),
    aiJobId: v.optional(v.id('aiJobs')),
    createdAt: v.number(),
  })
    .index('by_user', ['userId'])
    .index('by_user_created', ['userId', 'createdAt'])
    .index('by_jobApp', ['jobApplicationId'])
    .index('by_aiJobId', ['aiJobId']),

  /**
   * "Mi CV": a persistent, editable, structured resume owned by the user.
   * Created once from an uploaded CV or a roast, improved section by section
   * with accept/reject AI assists, exported deterministically, and duplicated
   * per job application (`parentDocumentId` points at the original).
   *
   * Creating, editing, duplicating and exporting are free; only AI assists
   * count against quota (see `resumeAssists`). Paths in `userEditedPaths`
   * were typed by the user and are never presented as AI-verified text.
   */
  resumeDocuments: defineTable({
    userId: v.id('users'),
    title: v.string(),
    locale: v.string(),
    ...resumeDocumentContentFields,
    ...resumeDocumentSettingsFields,
    sourceRoastId: v.optional(v.id('cvRoasts')),
    sourceAiJobId: v.optional(v.id('aiJobs')),
    importedFromResumeId: v.optional(v.id('generatedResumes')),
    jobApplicationId: v.optional(v.id('jobApplications')),
    parentDocumentId: v.optional(v.id('resumeDocuments')),
    userEditedPaths: v.array(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_user', ['userId'])
    .index('by_user_created', ['userId', 'createdAt'])
    .index('by_jobApp', ['jobApplicationId'])
    .index('by_parent', ['parentDocumentId'])
    .index('by_sourceRoast', ['sourceRoastId'])
    .index('by_aiJobId', ['sourceAiJobId'])
    .index('by_importedFrom', ['importedFromResumeId']),

  /**
   * Quota unit for the resume builder: one row per delivered AI assist
   * (extraction, improvement proposal, job tailoring). Inserted server-side by
   * `aiJobs.completeJob`, never by the client. `by_user_created` is what
   * `getFeatureUsageCount` reads for `featureTableMap.resumeBuilder`.
   */
  /**
   * "Mi material": text of documents the person uploaded so the AI can draw
   * facts from them (see RESUME_MATERIAL_LIMITS). Career data: owner-only,
   * erased with the account.
   */
  resumeMaterials: defineTable({
    userId: v.id('users'),
    title: v.string(),
    format: resumeMaterialFormatValidator,
    text: v.string(),
    chars: v.number(),
    createdAt: v.number(),
  }).index('by_user', ['userId']),

  resumeAssists: defineTable({
    userId: v.id('users'),
    documentId: v.optional(v.id('resumeDocuments')),
    target: v.string(),
    kind: resumeAssistKindValidator,
    aiJobId: v.optional(v.id('aiJobs')),
    createdAt: v.number(),
  })
    .index('by_user_created', ['userId', 'createdAt'])
    .index('by_document', ['documentId']),

  /**
   * Daily AI spend ledger, one row per UTC day for the total
   * (`userId` absent) and one per user who spent that day. Written by
   * `lib/aiSpend.recordAiSpend` when a job reaches a terminal state and after a
   * synchronous MCP call; read by the daily digest. Token-priced calls only:
   * realtime voice, Whisper and TTS are metered in their own tables.
   */
  aiSpendDaily: defineTable({
    day: v.string(), // 'YYYY-MM-DD', UTC
    userId: v.optional(v.id('users')),
    // Terminal jobs and sync MCP calls recorded (a job may span several provider calls).
    jobs: v.number(),
    inputTokens: v.number(),
    outputTokens: v.number(),
    costUsd: v.number(),
    updatedAt: v.number(),
  }).index('by_day_user', ['day', 'userId']),

  /**
   * Stripe customer mapping by authenticated user.
   */
  stripeCustomers: defineTable({
    userId: v.id('users'),
    email: v.optional(v.string()),
    stripeCustomerId: v.string(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_user', ['userId'])
    .index('by_stripeCustomerId', ['stripeCustomerId']),

  /**
   * Timed licences ("licencias de 2 h"): an admin-made link that gives anyone
   * who redeems it the `live_pass` plan from startsAt to endsAt (2 h later),
   * for a talk. Not a Stripe subscription. See convex/lib/timedLicenses.ts.
   */
  timedLicenses: defineTable({
    name: v.string(),
    code: v.string(),
    startsAt: v.number(),
    endsAt: v.number(),
    seats: v.number(),
    createdBy: v.id('users'),
    createdAt: v.number(),
    revokedAt: v.optional(v.number()),
    /**
     * Patched by the scheduled `markPhase` at startsAt and endsAt. Date.now()
     * stays the truth for the window; the patch is the write that makes every
     * cached query that read this licence recompute at the boundary.
     */
    phase: v.union(v.literal('upcoming'), v.literal('active'), v.literal('ended')),
    /**
     * Seats taken before `timedLicenseSeats` existed; no longer written. Every
     * holder's entitlement query reads this doc, so the live count lives in
     * `timedLicenseSeats` and a redemption does not re-run all of them.
     * `seatsTaken` falls back to it for a licence with no seat row yet.
     */
    redeemed: v.number(),
  })
    .index('by_code', ['code'])
    .index('by_startsAt', ['startsAt']),

  /** Seats taken of one timed licence (`redeem` and account erasure adjust it); one row per licence. */
  timedLicenseSeats: defineTable({
    licenseId: v.id('timedLicenses'),
    redeemed: v.number(),
  }).index('by_license', ['licenseId']),

  /** One user holding one seat of a timed licence. */
  timedLicenseRedemptions: defineTable({
    licenseId: v.id('timedLicenses'),
    userId: v.id('users'),
    redeemedAt: v.number(),
    /** Copy of the licence window (fixed at creation), so a user's licences can be found by window. */
    startsAt: v.number(),
    endsAt: v.number(),
  })
    .index('by_user_endsAt', ['userId', 'endsAt'])
    .index('by_license_user', ['licenseId', 'userId']),

  /**
   * Billing subscriptions and one-off purchases.
   */
  billingSubscriptions: defineTable({
    userId: v.id('users'),
    planCode: paidPlanCodeValidator,
    status: billingStatusValidator,
    stripeSubscriptionId: v.optional(v.string()),
    stripeCheckoutSessionId: v.optional(v.string()),
    stripeCustomerId: v.optional(v.string()),
    currentPeriodStart: v.optional(v.number()),
    currentPeriodEnd: v.optional(v.number()),
    expiresAt: v.optional(v.number()),
    cancelAtPeriodEnd: v.optional(v.boolean()),
    lastStripeEventAt: v.optional(v.number()),
    // Set while a chargeback is open: access is paused (status 'canceled')
    // and this keeps the state to restore if the dispute is won.
    disputeHold: v.optional(
      v.object({
        stripeDisputeId: v.optional(v.string()),
        status: billingStatusValidator,
        expiresAt: v.optional(v.number()),
        currentPeriodStart: v.optional(v.number()),
        currentPeriodEnd: v.optional(v.number()),
        cancelAtPeriodEnd: v.optional(v.boolean()),
        pausedAt: v.number(),
      }),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_user', ['userId'])
    .index('by_stripeSubscriptionId', ['stripeSubscriptionId'])
    .index('by_checkoutSessionId', ['stripeCheckoutSessionId'])
    // The daily lapse sweep reads only live (active/trialing) rows.
    .index('by_status', ['status']),

  /**
   * Stripe webhook event ledger for idempotency and observability. The raw
   * Stripe body (customer name, email, address) lives in `rawPayload` only
   * while an event is processing or failed; `summary` keeps IDs and amounts.
   */
  billingEvents: defineTable({
    stripeEventId: v.string(),
    type: v.string(),
    status: v.union(v.literal('processing'), v.literal('processed'), v.literal('failed')),
    rawPayload: v.optional(v.string()),
    summary: v.optional(billingEventSummaryValidator),
    error: v.optional(v.string()),
    createdAt: v.number(),
    processedAt: v.number(),
    // Set only on Payment Link sales (no billingSubscriptions row to carry them).
    userId: v.optional(v.id('users')),
    stripeCheckoutSessionId: v.optional(v.string()),
  })
    .index('by_stripeEventId', ['stripeEventId'])
    // Range on createdAt so windowed reads (integrity digest, coupon stats) skip older events.
    .index('by_type_createdAt', ['type', 'createdAt'])
    .index('by_status_createdAt', ['status', 'createdAt']),

  /**
   * Refunds and disputes that arrived before the payment granted a plan.
   *
   * Stripe does not order webhooks, so a refund can land before its
   * checkout or subscription event. The mark makes processStripeWebhook
   * refuse any later grant for the same checkout session, payment intent or
   * subscription.
   */
  billingPaymentReversals: defineTable({
    stripeEventId: v.string(),
    type: v.string(),
    stripeCheckoutSessionId: v.optional(v.string()),
    stripePaymentIntentId: v.optional(v.string()),
    stripeSubscriptionId: v.optional(v.string()),
    // Chargeback marks: 'charge.dispute.created'/'updated' while open (a won
    // dispute removes them), 'charge.dispute.lost' once lost (permanent).
    stripeDisputeId: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index('by_checkoutSessionId', ['stripeCheckoutSessionId'])
    .index('by_paymentIntentId', ['stripePaymentIntentId'])
    .index('by_stripeSubscriptionId', ['stripeSubscriptionId']),

  /**
   * Successful 100%-discount checkout redemptions.
   *
   * Stripe remains the payment source of truth. This compact ledger lets the
   * app enforce one full-discount voucher per account without repeatedly
   * scanning raw webhook payloads. Superseded rows remain for auditability;
   * `rejected` rows are second full-discount vouchers that granted nothing.
   */
  voucherRedemptions: defineTable({
    userId: v.id('users'),
    planCode: paidPlanCodeValidator,
    stripeEventId: v.string(),
    stripeCheckoutSessionId: v.string(),
    promotionCodeId: v.optional(v.string()),
    amountDiscount: v.number(),
    currency: v.optional(v.string()),
    status: v.union(v.literal('confirmed'), v.literal('superseded'), v.literal('rejected')),
    redeemedAt: v.number(),
    resolvedAt: v.optional(v.number()),
  })
    .index('by_user', ['userId'])
    .index('by_session', ['stripeCheckoutSessionId'])
    // The integrity digest reads only confirmed redemptions.
    .index('by_status', ['status']),

  /**
   * One row per paid checkout with a confirmation email (TRLGDCU art. 98.7).
   * It is also the legal record of the buyer's request to start right away
   * (art. 98.8), so it is kept with the billing records: an account deletion
   * leaves only the opaque user ID. No email address or name: the email goes
   * to the account's address, read when it is sent.
   */
  purchaseConfirmations: defineTable({
    stripeCheckoutSessionId: v.string(),
    userId: v.id('users'),
    planCode: purchaseConfirmationPlanCodeValidator,
    ...purchaseConfirmationArgValidator.fields,
    locale: purchaseConfirmationLocaleValidator,
    createdAt: v.number(),
    // scheduled: waiting to send or retry; unconfirmed: may have gone out
    // (no answer from Resend), never resent; skipped: kill switch off.
    emailStatus: v.union(
      v.literal('scheduled'),
      v.literal('sent'),
      v.literal('failed'),
      v.literal('unconfirmed'),
      v.literal('skipped'),
    ),
    /** Send attempts in the current round (`purchaseConfirmationEmails.send`). */
    attempts: v.number(),
    sentAt: v.optional(v.number()),
    providerId: v.optional(v.string()),
  }).index('by_session', ['stripeCheckoutSessionId']),

  /**
   * Right of withdrawal (desistimiento, TRLGDCU arts. 102-108): one row per
   * purchase withdrawn, from the in-app button (`withdrawals.requestWithdrawal`),
   * or recorded by an admin for a notice sent by email. `requestedAt` is the
   * notice date both deadlines count from. Kept with the billing records as
   * the legal record; the acknowledgement goes to the account's address read
   * at send time..
   */
  withdrawalRequests: defineTable({
    userId: v.id('users'),
    billingSubscriptionId: v.id('billingSubscriptions'),
    planCode: paidPlanCodeValidator,
    requestedAt: v.number(),
    status: v.union(v.literal('received'), v.literal('refunded'), v.literal('rejected')),
    source: v.union(v.literal('in_app'), v.literal('email'), v.literal('admin')),
    /** Admin note (why rejected, how the notice arrived). */
    note: v.optional(v.string()),
    locale: v.optional(purchaseConfirmationLocaleValidator),
    /** Refund made in Stripe, in minor units (0 when nothing was left to refund). */
    refundAmountCents: v.optional(v.number()),
    refundId: v.optional(v.string()),
    /** Who recorded the refund: the admin flow, or the Stripe webhook (e.g. a Dashboard refund). */
    refundSource: v.optional(v.union(v.literal('admin'), v.literal('stripe'))),
    resolvedAt: v.optional(v.number()),
    resolvedBy: v.optional(v.id('users')),
    // Acknowledgement email (in-app requests). scheduled: waiting to send or
    // retry; unconfirmed: may have gone out, never resent; skipped: kill switch.
    ackStatus: v.optional(
      v.union(
        v.literal('scheduled'),
        v.literal('sent'),
        v.literal('failed'),
        v.literal('unconfirmed'),
        v.literal('skipped'),
      ),
    ),
    ackAttempts: v.optional(v.number()),
    ackSentAt: v.optional(v.number()),
    ackProviderId: v.optional(v.string()),
    adminNotifiedAt: v.optional(v.number()),
    /** Follow-up: Stripe refused `cancel_at_period_end`; the admin must stop the renewal by hand. */
    renewalStopFailed: v.optional(v.boolean()),
  })
    .index('by_user', ['userId'])
    .index('by_status', ['status', 'requestedAt'])
    .index('by_subscription', ['billingSubscriptionId']),

  /**
   * IP-based rate limiting for API endpoints.
   * Persisted in Convex to work across serverless instances.
   * Cleaned up hourly by cron.
   */
  ipRateLimits: defineTable({
    ip: v.string(),
    endpoint: v.string(),
    count: v.number(),
    windowStart: v.number(),
  })
    .index('by_ip_endpoint', ['ip', 'endpoint'])
    .index('by_window', ['windowStart']),

  /**
   * Short-lived quota reservations for synchronous user-MCP AI calls.
   * Created before Anthropic runs and released after result persistence.
   */
  aiUsageReservations: defineTable({
    userId: v.id('users'),
    feature: v.string(),
    expiresAt: v.number(),
    createdAt: v.number(),
  })
    .index('by_user_feature', ['userId', 'feature'])
    .index('by_expiresAt', ['expiresAt']),

  /**
   * Per-user feature limit overrides and block status.
   * If no entry exists, default limits (FEATURE_LIMIT=3) apply.
   * Blocked users cannot use any features regardless of credits.
   */
  userLimits: defineTable({
    userId: v.id('users'),
    cvRoastLimit: v.optional(v.number()),
    salaryLimit: v.optional(v.number()),
    linkedinLimit: v.optional(v.number()),
    mockInterviewLimit: v.optional(v.number()),
    coverLetterLimit: v.optional(v.number()),
    resumeBuilderLimit: v.optional(v.number()),
    jobFitLimit: v.optional(v.number()),
    selfMappingLimit: v.optional(v.number()),
    isBlocked: v.boolean(),
    blockedReason: v.optional(v.string()),
    updatedAt: v.number(),
  }).index('by_user', ['userId']),

  /**
   * Newsletter editions - template-based newsletter content with scheduling.
   * Status workflow: draft -> scheduled -> sent
   */
  newsletterEditions: defineTable({
    editionNumber: v.number(),
    /** Template: the headline. Plain: the admin's label for the edition (never sent). */
    title: v.string(),
    /** Template: the preview text. Plain: a copy of `plain.preheader` ('' when none), for the admin list. */
    previewText: v.string(),

    /** Absent = the Career Drop template; `plain` = a personal-looking campaign email (`plain`). */
    kind: v.optional(v.literal('plain')),
    /** Content of a plain edition (convex/lib/plainEmail.ts). */
    plain: v.optional(plainContentValidator),

    // Template sections (always set on template editions; absent on plain ones)
    tipOfTheWeek: v.optional(
      v.object({
        title: v.string(),
        content: v.string(),
      }),
    ),
    featuredResource: v.optional(
      v.object({
        title: v.string(),
        description: v.string(),
        url: v.string(),
        type: v.union(v.literal('template'), v.literal('guide'), v.literal('tool')),
      }),
    ),
    motivationalQuote: v.optional(
      v.object({
        quote: v.string(),
        author: v.string(),
      }),
    ),

    // Optional sections
    communityHighlight: v.optional(
      v.object({
        content: v.string(),
      }),
    ),
    ctaSection: v.optional(
      v.object({
        title: v.string(),
        buttonText: v.string(),
        url: v.string(),
      }),
    ),

    /**
     * Who receives it; absent = every subscriber with marketing consent.
     * Campaign filters (convex/lib/campaignAudience.ts) only narrow it.
     */
    audience: v.optional(editionAudienceValidator),
    /** When an A/B arm froze (scheduled or claimed); it reaches only who subscribed by then. Cleared when the audience changes. */
    splitFrozenAt: v.optional(v.number()),
    /** Sent one by one by an automation (`newsletterAutomations`), never broadcast: schedule and send refuse it. */
    automation: v.optional(v.literal('diagnosticFollowUp')),
    /** First time a send claimed it; a plain edition's content and audience are frozen from then on. */
    firstClaimedAt: v.optional(v.number()),
    /** An A/B arm an admin gave up on: it never sends, and the rest takes its bucket. */
    abandonedAt: v.optional(v.number()),
    /** Automatic retries of a failed send by `campaignWatch.check` (at most 2). */
    autoRetries: v.optional(v.number()),
    /**
     * `raw`: text and URLs stored as typed, escaped when the email is rendered.
     * Absent on editions written before that: stored HTML-escaped, once per
     * save; `newsletterEditions.ts` decodes them on read and converts on save.
     */
    contentFormat: v.optional(v.literal('raw')),

    // Scheduling. `sending` while the recipient pages are delivered (updatedAt
    // is its heartbeat); `failed` when a page could not be delivered, and
    // `sendNow` retries it, skipping who already got it.
    status: v.union(
      v.literal('draft'),
      v.literal('scheduled'),
      v.literal('sending'),
      v.literal('sent'),
      v.literal('failed'),
    ),
    scheduledFor: v.optional(v.number()),
    sentAt: v.optional(v.number()),
    /** Recipients delivered so far (final once `sent`). */
    recipientCount: v.optional(v.number()),
    /** Recipients Resend permanently refused (bad address, invalid payload); never retried. */
    skippedCount: v.optional(v.number()),
    /** Why the last send attempt stopped, while `failed`. */
    sendError: v.optional(v.string()),

    // Audit
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_status', ['status'])
    .index('by_edition', ['editionNumber'])
    .index('by_split_key', ['audience.split.key']),

  /**
   * Unsubscribe tokens for newsletter.
   * One-time tokens for secure unsubscribe links.
   * Valid for a year (convex/lib/unsubscribeTokens.ts).
   */
  newsletterUnsubscribeTokens: defineTable({
    email: v.string(),
    token: v.string(),
    createdAt: v.number(),
    expiresAt: v.optional(v.number()),
    used: v.boolean(),
    /**
     * What the link unsubscribes from; absent means the newsletter. `test`:
     * the link of a single-address test send, which works but changes nothing.
     */
    scope: v.optional(v.union(v.literal('jobSearch'), v.literal('test'))),
    /** The edition this link was minted for; a retry reuses it (same email, same idempotency key). */
    editionId: v.optional(v.id('newsletterEditions')),
    /** Set once Resend accepted that edition for this address, so a retry skips it. */
    deliveredAt: v.optional(v.number()),
    /** Set when Resend permanently refused this address for that edition; a retry skips it too. */
    skippedAt: v.optional(v.number()),
    skipReason: v.optional(v.string()),
    /** Resend's email id for this delivery, joined by the webhook (convex/resendWebhook.ts). */
    resendMessageId: v.optional(v.string()),
    /** The subscriber row this delivery went to (webhook suppression does not depend on email casing). */
    subscriberId: v.optional(v.id('newsletterSubscribers')),
    /** `jobSearch` scope: the account the reminder went to, so a complaint turns its reminders off. */
    userId: v.optional(v.id('users')),
    /** `{nombre}` fixed when the token was minted, so a retried batch renders the same bytes. */
    firstName: v.optional(v.string()),
    /** Whether this delivery shows the edition's extra line (`plain.extraLine`), fixed with `firstName`. */
    showExtraLine: v.optional(v.boolean()),
    /** Resend's `email.delivered` event: the receiving server took it (`deliveredAt` is Resend accepting it). */
    deliveryConfirmedAt: v.optional(v.number()),
    /** A `Permanent` bounce (`bouncedAt` is any bounce). */
    hardBouncedAt: v.optional(v.number()),
    /** Diagnostic follow-up slot: when the next attempt is due, how many ran, and the last error (no PII). */
    followUpDueAt: v.optional(v.number()),
    followUpAttempts: v.optional(v.number()),
    followUpLastError: v.optional(v.string()),
    /** The automation this slot belongs to: one slot per address and automation, whatever its edition. */
    automation: v.optional(v.literal('diagnosticFollowUp')),
    /** Lease on a follow-up attempt: only its owner may finish it; another run waits until `followUpLeaseUntil`. */
    followUpLeaseOwner: v.optional(v.string()),
    followUpLeaseUntil: v.optional(v.number()),
    /** Written before Resend is called: an attempt not yet resolved (delivered or skipped) may have reached the inbox. */
    attemptedAt: v.optional(v.number()),
    /** Resend's `email.failed` event. */
    failedAt: v.optional(v.number()),
    /** Resend's `email.suppressed`: it never sent it (its own suppression list). Not a delivery. */
    suppressedAt: v.optional(v.number()),
    /**
     * An attempt left unresolved past 23 h: Resend's idempotency key may have
     * expired, so it is never sent again automatically. Counts as reached;
     * an admin checks it by hand (Resend dashboard, tag `token_id`).
     */
    attemptExpiredAt: v.optional(v.number()),
    /** First time Resend reported each event for this delivery (unique per recipient and edition); `bouncedAt` = any bounce. */
    openedAt: v.optional(v.number()),
    clickedAt: v.optional(v.number()),
    bouncedAt: v.optional(v.number()),
    complainedAt: v.optional(v.number()),
  })
    .index('by_token', ['token'])
    .index('by_resendMessageId', ['resendMessageId'])
    .index('by_followUpDueAt', ['followUpDueAt'])
    .index('by_automation_email', ['automation', 'email'])
    .index('by_email', ['email'])
    .index('by_expiresAt', ['expiresAt'])
    .index('by_edition_email', ['editionId', 'email'])
    .index('by_userId', ['userId']),

  /** What `campaignWatch.check` already emailed the owner about (one row per watch key). */
  opsAlerts: defineTable({
    key: v.literal('campaignWatch'),
    alertedKeys: v.array(v.string()),
    updatedAt: v.number(),
  }).index('by_key', ['key']),

  /**
   * Inactive-rule runs an admin left scheduled (`newsletterCampaign.scheduleInactiveRun`).
   * A row in `running` authorizes that run's internal reads and writes.
   */
  scheduledInactiveRuns: defineTable({
    editionIds: v.array(v.id('newsletterEditions')),
    openTrackingCheckedEditionIds: v.optional(v.array(v.id('newsletterEditions'))),
    runAt: v.number(),
    jobId: v.optional(v.id('_scheduled_functions')),
    status: v.union(
      v.literal('pending'),
      v.literal('running'),
      v.literal('done'),
      v.literal('partial'),
      v.literal('refused'),
      v.literal('failed'),
      v.literal('cancelled'),
    ),
    startedAt: v.optional(v.number()),
    /** The real run's id, stored before its first write: undo with unmarkCampaignInactive. */
    markedAt: v.optional(v.number()),
    /** Whether the outcome email went out; the watchdog re-sends `subject`/`text` when not. */
    notified: v.optional(v.boolean()),
    subject: v.optional(v.string()),
    text: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
  }),

  /**
   * Operational health checks, one row per key. `resendSendKey`: the hourly
   * check of RESEND_API_KEY (convex/resendHealth.ts) and its alert state.
   */
  opsHealth: defineTable({
    key: v.literal('resendSendKey'),
    status: v.union(v.literal('ok'), v.literal('invalid'), v.literal('missing'), v.literal('unreachable')),
    unreachableRuns: v.number(),
    failingSince: v.optional(v.number()),
    alertedAt: v.optional(v.number()),
    checkedAt: v.number(),
  }).index('by_key', ['key']),

  /**
   * Newsletter automations: one row per key. `diagnosticFollowUp` sends the
   * plain edition `editionId` 24 h after a career diagnostic, while `enabled`
   * and before `sendBefore` (convex/newsletterCampaign.ts). Off unless an
   * admin switches it on.
   */
  newsletterAutomations: defineTable({
    key: v.literal('diagnosticFollowUp'),
    enabled: v.boolean(),
    editionId: v.optional(v.id('newsletterEditions')),
    sendBefore: v.optional(v.number()),
    /** Diagnostics before this instant get no follow-up, even while on (switch on ahead of time). */
    startsAt: v.optional(v.number()),
    updatedAt: v.number(),
  }).index('by_key', ['key']),

  /**
   * Resend webhook deliveries already processed, by `svix-id`, so a redelivery
   * or a replay changes nothing. No email or payload: the type, Resend's email
   * id and the bounce type only. An event for an email whose delivery is not
   * recorded yet is parked here and applied by `recordDeliveries`. Pruned
   * after 30 days.
   */
  newsletterWebhookEvents: defineTable({
    svixId: v.string(),
    type: v.string(),
    resendMessageId: v.optional(v.string()),
    receivedAt: v.number(),
    /** Resend's bounce type, for a parked bounce. */
    bounceType: v.optional(v.string()),
    /** A click on the unsubscribe link (not counted). */
    unsubscribeClick: v.optional(v.boolean()),
    /** No delivery had this Resend id yet: `recordDeliveries` applies it when the delivery is recorded. */
    parked: v.optional(v.boolean()),
  })
    .index('by_svixId', ['svixId'])
    .index('by_receivedAt', ['receivedAt'])
    .index('by_resendMessageId_parked', ['resendMessageId', 'parked']),

  /**
   * App settings - configurable values for the platform.
   * Single document pattern (key-value store).
   */
  settings: defineTable({
    key: v.string(),
    value: v.any(),
    updatedAt: v.number(),
  }).index('by_key', ['key']),

  /**
   * Staff/testimonials - team member testimonials shown on landing page.
   * Replaces hardcoded TESTIMONIALS constant.
   */
  staff: defineTable({
    quote: v.string(),
    name: v.string(),
    role: v.string(),
    company: v.optional(v.string()),
    image: v.optional(v.string()),
    order: v.number(),
    isActive: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index('by_order', ['order']),

  /**
   * Unified feedback - contextual feedback collected after feature use.
   * Replaces both bugReports and featureFeedback tables.
   */
  feedback: defineTable({
    message: v.string(),
    feature: v.optional(
      v.union(
        v.literal('cvRoast'),
        v.literal('salaryRadar'),
        v.literal('brandBoost'),
        v.literal('resumeBuilder'),
        v.literal('general'),
      ),
    ),
    pageUrl: v.string(),
    email: v.optional(v.string()),
    analysisId: v.optional(v.string()),
    status: v.union(v.literal('new'), v.literal('reviewed'), v.literal('archived')),
    createdAt: v.number(),
  })
    .index('by_status', ['status'])
    .index('by_email', ['email']),

  /**
   * Aggregated table counts for efficient admin queries.
   * Updated on every insert/delete to avoid full table scans.
   */
  tableCounts: defineTable({
    tableName: v.string(),
    count: v.number(),
    updatedAt: v.number(),
  }).index('by_tableName', ['tableName']),

  /**
   * Mock interview sessions - AI-powered interview practice with feedback.
   * Rate limited to 3 per email.
   */
  mockInterviews: defineTable({
    userId: v.id('users'),
    company: v.string(), // 'amazon' | 'apple' | 'general'
    // Company the candidate typed when practicing with the generic bank.
    companyName: v.optional(v.string()),
    question: v.string(),
    questionCategory: v.string(),
    questionType: v.optional(mockInterviewQuestionTypeValidator),
    userResponse: v.string(),
    responseMethod: v.string(), // 'voice' | 'text'
    // Voice pipeline (#1): audio captured from MediaRecorder is uploaded to
    // Convex Storage and transcribed with a hosted Whisper model. These fields
    // describe the initial response's audio; Web Speech is the fallback source.
    audioStorageId: v.optional(v.id('_storage')),
    transcriptSource: v.optional(v.union(v.literal('whisper'), v.literal('webspeech'))),
    transcriptSegments: v.optional(
      v.array(
        v.object({
          start: v.number(),
          end: v.number(),
          text: v.string(),
        }),
      ),
    ),
    asrLatencyMs: v.optional(v.number()),
    // Fluency analysis (#2): deterministic metrics derived from Whisper segments.
    fluencyMetrics: v.optional(
      v.object({
        fillerCount: v.number(),
        fillerRate: v.number(),
        wordsPerMinute: v.number(),
        longPauses: v.number(),
        durationSeconds: v.number(),
        fluencyScore: v.number(),
      }),
    ),
    feedbackLevel: v.string(), // 'gentle' | 'honest' | 'brutal' | 'savage'
    seniorityLevel: v.optional(v.string()), // 'junior' | 'senior' | 'people-manager' | 'ic'
    followUps: v.optional(
      v.array(
        v.object({
          question: v.string(),
          response: v.string(),
          responseMethod: v.string(),
        }),
      ),
    ),
    // Legacy rows hold one answer's analysis; voice rows (`format: 'voice'`)
    // hold the whole interview's analysis.
    analysis: v.union(
      v.object({
        overallScore: v.number(),
        percentile: v.string(),
        verdict: v.string(),
        contentAnalysis: v.object({
          score: v.number(),
          relevance: v.string(),
          depth: v.string(),
          examples: v.string(),
          feedback: v.array(v.string()),
        }),
        structureAnalysis: v.object({
          score: v.number(),
          starMethod: v.string(),
          clarity: v.string(),
          flow: v.string(),
          feedback: v.array(v.string()),
        }),
        impactAnalysis: v.object({
          score: v.number(),
          metrics: v.string(),
          results: v.string(),
          learnings: v.string(),
          feedback: v.array(v.string()),
        }),
        companyFitAnalysis: v.object({
          score: v.number(),
          alignment: v.string(),
          values: v.array(v.string()),
          feedback: v.array(v.string()),
        }),
        improvements: v.array(
          v.object({
            category: v.string(),
            original: v.string(),
            improved: v.string(),
            tip: v.string(),
          }),
        ),
        improvedResponse: v.string(),
        actionItems: v.array(v.string()),
        // Always emitted by MOCK_INTERVIEW_TOOL and rendered in the summary UI;
        // optional so pre-existing rows saved before this field still validate.
        deliveryTips: v.optional(v.string()),
      }),
      voiceInterviewAnalysisOutputValidator,
    ),
    // Voice interview (gpt-realtime): one row per call, analysed as a whole.
    format: v.optional(v.literal('voice')),
    voiceSessionId: v.optional(v.id('voiceInterviewSessions')),
    transcript: v.optional(v.array(voiceTranscriptTurnValidator)),
    durationSeconds: v.optional(v.number()),
    interviewType: v.optional(voiceInterviewTypeValidator),
    language: v.optional(voiceInterviewLanguageValidator),
    role: v.optional(v.string()),
    coachTips: v.optional(v.array(voiceCoachTipValidator)),
    title: v.optional(v.string()),
    model: v.optional(v.string()),
    jobApplicationId: v.optional(v.id('jobApplications')),
    aiJobId: v.optional(v.id('aiJobs')),
    // Full interview this answer belongs to; absent for single questions.
    sessionId: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index('by_user', ['userId'])
    .index('by_user_created', ['userId', 'createdAt'])
    .index('by_jobApp', ['jobApplicationId'])
    .index('by_user_question', ['userId', 'question'])
    .index('by_user_session', ['userId', 'sessionId']),

  /**
   * Voice mock interview calls (gpt-realtime over WebRTC). The row is the
   * minute ledger: a call reserves `reservedSeconds` before it is minted and
   * settles `usedSeconds` (server wall clock from mint to hang-up) when it
   * ends. The server hangs the call up at the reservation, so a client can
   * never talk past what it reserved.
   */
  voiceInterviewSessions: defineTable({
    userId: v.id('users'),
    status: v.union(v.literal('reserved'), v.literal('live'), v.literal('ended'), v.literal('failed')),
    company: v.string(),
    companyName: v.optional(v.string()),
    role: v.string(),
    seniority: v.optional(v.string()),
    interviewType: voiceInterviewTypeValidator,
    durationMinutes: v.number(),
    language: voiceInterviewLanguageValidator,
    jobApplicationId: v.optional(v.id('jobApplications')),
    // False for admins, testers and whitelisted accounts: measured, never capped.
    metered: v.boolean(),
    reservedSeconds: v.number(),
    usedSeconds: v.optional(v.number()),
    // usedSeconds is in the owner's lifetime voiceChargedSeconds counter (lib/tables.ts):
    // set by the settlement that added it, or by dataMaintenance.backfillVoiceChargedSeconds.
    countedInChargedSeconds: v.optional(v.boolean()),
    callId: v.optional(v.string()),
    createdAt: v.number(),
    startedAt: v.optional(v.number()),
    lastHeartbeatAt: v.optional(v.number()),
    // First heartbeat after the mint: the call came up (checkConnected hangs up a call without one).
    connectedAt: v.optional(v.number()),
    endedAt: v.optional(v.number()),
    endReason: v.optional(voiceEndReasonValidator),
    // No longer written: the one-call Free rule (2026-10-30) marked calls settled with no heartbeat.
    // Kept so the rows stored under that rule still validate.
    neverConnected: v.optional(v.boolean()),
    hangupAt: v.optional(v.number()),
    transcript: v.optional(v.array(voiceTranscriptTurnValidator)),
    textFallbackUsed: v.optional(v.boolean()),
    usage: v.optional(voiceUsageValidator),
    analysisJobId: v.optional(v.id('aiJobs')),
    mockInterviewId: v.optional(v.id('mockInterviews')),
    // The CV the interviewer was given (the job posting is jobApplicationId's).
    cvSource: v.optional(voiceCvSourceValidator),
    // Optional coach panel, separate from the interviewer, which never gives feedback.
    liveFeedback: v.optional(v.boolean()),
    coachTips: v.optional(v.array(voiceCoachTipValidator)),
    coachUsage: v.optional(v.object({ inputTokens: v.number(), outputTokens: v.number(), tips: v.number() })),
  })
    .index('by_user_created', ['userId', 'createdAt'])
    .index('by_user_status', ['userId', 'status'])
    .index('by_status', ['status']),

  /**
   * TTS cache (#4): synthesized interview-question audio keyed by a hash of
   * (question + locale + voice). Same question → same audio, synthesized once.
   * Cached content is the public, curated interview question (no user data), so
   * the key is intentionally global — every user shares one synthesis per question.
   */
  ttsCache: defineTable({
    hash: v.string(),
    audioStorageId: v.id('_storage'),
    locale: v.string(),
    voice: v.string(),
    createdAt: v.number(),
  }).index('by_hash', ['hash']),

  /**
   * Audio ownership claims for the ASR pipeline (#1 hardening). transcribeAudio
   * accepts a client-supplied storageId; this table enforces that a given audio
   * blob can only ever be transcribed by the user who first uploaded it, so a
   * caller cannot transcribe another user's interview audio.
   */
  audioOwners: defineTable({
    storageId: v.id('_storage'),
    userId: v.id('users'),
    createdAt: v.number(),
    // Set when Whisper was paid for this blob; a second transcription is refused.
    transcribedAt: v.optional(v.number()),
  })
    .index('by_storage', ['storageId'])
    .index('by_user', ['userId']),

  /**
   * ASR eval dataset (#3): fixed audio samples with ground-truth transcripts.
   * runAsrEval transcribes each via hosted Whisper and stores WER + latency,
   * giving a reproducible offline measure of ASR quality. Admin-managed.
   */
  asrEvalSamples: defineTable({
    label: v.string(),
    locale: v.string(),
    audioStorageId: v.id('_storage'),
    groundTruthTranscript: v.string(),
    // Last eval result (overwritten on each runAsrEval pass).
    lastWer: v.optional(v.number()),
    lastHypothesis: v.optional(v.string()),
    lastLatencyMs: v.optional(v.number()),
    lastEvaluatedAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    createdAt: v.number(),
  }),

  /**
   * Job applications tracker — candidate pipeline management.
   */
  jobApplications: defineTable({
    userId: v.id('users'),
    company: v.string(),
    role: v.string(),
    jobDescription: v.optional(v.string()),
    url: v.optional(v.string()),
    salaryMin: v.optional(v.number()),
    salaryMax: v.optional(v.number()),
    location: v.optional(v.string()),
    workMode: v.optional(v.string()),
    status: v.union(
      v.literal('wishlist'),
      v.literal('saved'),
      v.literal('preparing'),
      v.literal('applied'),
      v.literal('interview'),
      v.literal('interviewing'),
      v.literal('offer'),
      v.literal('rejected'),
      v.literal('closed'),
    ),
    notes: v.optional(v.string()),
    /**
     * Whether the application has a job description, so lists can say so
     * without reading the text (it moves to jobApplicationDetails). Unset on
     * rows written before it existed: read it through `hasJobDescription()`.
     */
    hasJobDescription: v.optional(v.boolean()),
    /**
     * Set once the text was written only to jobApplicationDetails (the legacy
     * fields above were cleared), so `getMyJobs` joins the details row for the
     * clients that still read the text from that list (the iOS app).
     */
    legacyTextCleared: v.optional(v.boolean()),
    appliedAt: v.optional(v.number()),
    /** Next upcoming interview; mirrors the soonest future entry of interviewDates. */
    interviewAt: v.optional(v.number()),
    /** Every interview date the user recorded (job-search v2), ascending. */
    interviewDates: v.optional(v.array(v.number())),
    /** Status transitions, oldest first, bounded; rows from before v2 have none. */
    statusHistory: v.optional(v.array(v.object({ status: v.string(), at: v.number() }))),
    offerOutcome: v.optional(v.union(v.literal('pending'), v.literal('accepted'), v.literal('declined'))),
    referral: v.optional(v.boolean()),
    /** How the application was sent (live tracker); drives the funnel by channel. */
    channel: v.optional(jobApplicationChannelValidator),
    /** Person who referred the user (free text; mirrors the linked contact's name). */
    referredBy: v.optional(v.string()),
    /** The networking contact who referred the user, when linked. */
    referredByContactId: v.optional(v.id('networkingContacts')),
    /** Recruiter or person the user talks to about this application. */
    contact: v.optional(jobApplicationContactValidator),
    /** Last time the user and the company were in touch; base for follow-up reminders. */
    lastInteractionAt: v.optional(v.number()),
    nextAction: v.optional(v.string()),
    nextActionDueAt: v.optional(v.number()),
    /** Why the application ended and which side ended it (the user or the company). */
    closeReason: v.optional(v.string()),
    closedBy: v.optional(jobApplicationClosedByValidator),
    /** Reminder bookkeeping so each email is sent once. */
    followUpRemindedAt: v.optional(v.number()),
    /** The user wrote to the recruiter after applying ("Ya escribí" in Modo candidatura). */
    followedUpAt: v.optional(v.number()),
    interviewRemindedFor: v.optional(v.number()),
    /** nextActionDueAt the deadline email went out for (moving the date re-arms it). */
    nextActionRemindedFor: v.optional(v.number()),
    /** Interview date the thank-you suggestion went out for. */
    thankYouRemindedFor: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_userId', ['userId'])
    .index('by_nextActionDueAt', ['nextActionDueAt'])
    .index('by_referredByContactId', ['referredByContactId'])
    .index('by_status_appliedAt', ['status', 'appliedAt'])
    .index('by_interviewAt', ['interviewAt'])
    .index('by_userId_updatedAt', ['userId', 'updatedAt']),

  /**
   * The large free text of a job application (up to 30k characters), one row
   * per application, so lists, counts and the home read small documents
   * (docs/decisions/0016-job-application-details.md). Written by the
   * application write path only (`lib/jobApplicationWrite.ts`); readers go
   * through `lib/jobApplicationDetails.ts`, which falls back to the legacy
   * `jobApplications.jobDescription`/`notes` until the contract phase. No row
   * when the application has no text.
   */
  jobApplicationDetails: defineTable({
    userId: v.id('users'),
    jobApplicationId: v.id('jobApplications'),
    jobDescription: v.optional(v.string()),
    notes: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index('by_jobApplicationId_userId', ['jobApplicationId', 'userId'])
    .index('by_userId', ['userId']),

  /**
   * Networking contacts (live tracker 1f): people the user talks to, at which
   * company, and whether they can refer. An application links its referrer
   * through referredByContactId. Self Mapping adds suggested people here too.
   */
  networkingContacts: defineTable({
    userId: v.id('users'),
    name: v.string(),
    company: v.optional(v.string()),
    role: v.optional(v.string()),
    linkedinUrl: v.optional(v.string()),
    canRefer: v.optional(v.boolean()),
    notes: v.optional(v.string()),
    lastInteractionAt: v.optional(v.number()),
    source: v.union(v.literal('manual'), v.literal('self_mapping')),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index('by_user', ['userId']),

  /**
   * Job Fit Results - AI-scored compatibility between user profile and job posting.
   * Linked to a jobApplication; stores dimensional scores, gaps, and strengths.
   */
  jobFitResults: defineTable({
    userId: v.id('users'),
    jobApplicationId: v.id('jobApplications'),
    overallScore: v.number(),
    recommendation: v.string(),
    recommendationReasoning: v.string(),
    dimensions: v.array(
      v.object({
        key: v.string(),
        score: v.number(),
        reasoning: v.string(),
      }),
    ),
    gaps: v.array(v.string()),
    strengths: v.array(v.string()),
    model: v.optional(v.string()),
    aiJobId: v.optional(v.id('aiJobs')),
    createdAt: v.number(),
  })
    .index('by_user_created', ['userId', 'createdAt'])
    .index('by_jobApplication', ['jobApplicationId']),

  /**
   * Self Mapping: roles the user can target, computed from their CV and
   * preferences. One row is one plan use; a recompute after a discard patches
   * the same row (`refinements`, capped) and spends no use.
   */
  selfMaps: defineTable({
    userId: v.id('users'),
    preferences: selfMapPreferencesValidator,
    locale: v.string(),
    roles: v.array(selfMapRoleValidator),
    discarded: v.array(selfMapDiscardedValidator),
    refinements: v.number(),
    model: v.optional(v.string()),
    aiJobId: v.optional(v.id('aiJobs')),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index('by_user_created', ['userId', 'createdAt']),

  /**
   * Public job ads read daily from the curated employers' ATS boards
   * (convex/lib/dailyOffers/sources.ts). Employer data, not user data. The
   * description lives in jobPostingDetails so matching reads stay small.
   */
  jobPostings: defineTable({
    provider: atsProviderValidator,
    board: v.string(),
    externalId: v.string(),
    company: v.string(),
    title: v.string(),
    location: v.optional(v.string()),
    workMode: v.optional(postingWorkModeValidator),
    applyUrl: v.string(),
    postedAt: v.optional(v.number()),
    open: v.boolean(),
    firstSeenAt: v.number(),
    /** Set when the ad is first read, changes or reopens, and when it closes (then it is the close time, for retention). */
    lastSeenAt: v.number(),
  })
    .index('by_source_external', ['provider', 'board', 'externalId'])
    .index('by_source_open', ['provider', 'board', 'open', 'lastSeenAt'])
    .index('by_open_lastSeen', ['open', 'lastSeenAt'])
    .searchIndex('search_title', { searchField: 'title', filterFields: ['open'] }),

  jobPostingDetails: defineTable({
    postingId: v.id('jobPostings'),
    description: v.string(),
  }).index('by_posting', ['postingId']),

  /**
   * The offers proposed to a user on a day (Europe/Madrid date), with their
   * decision. A snapshot of the ad is kept so the list survives the posting's
   * cleanup. Approving only saves the offer to the tracker: nothing is sent.
   */
  dailyOfferPicks: defineTable({
    userId: v.id('users'),
    postingId: v.id('jobPostings'),
    day: v.string(),
    company: v.string(),
    title: v.string(),
    location: v.optional(v.string()),
    workMode: v.optional(postingWorkModeValidator),
    applyUrl: v.string(),
    score: v.number(),
    matchedRole: v.string(),
    matchedKeywords: v.array(v.string()),
    status: dailyOfferStatusValidator,
    discardReason: v.optional(dailyOfferDiscardReasonValidator),
    discardNote: v.optional(v.string()),
    jobApplicationId: v.optional(v.id('jobApplications')),
    decidedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index('by_user_day', ['userId', 'day'])
    .index('by_user_status_decided', ['userId', 'status', 'decidedAt'])
    .index('by_created', ['createdAt']),

  /**
   * "My target roles" (at most five per user), saved from Self Mapping or
   * typed by hand. The daily job offers and the CV headline read them.
   */
  targetRoles: defineTable({
    userId: v.id('users'),
    title: v.string(),
    titleKey: v.string(),
    atsKeywords: v.array(v.string()),
    fit: v.optional(v.number()),
    selfMapId: v.optional(v.id('selfMaps')),
    createdAt: v.number(),
  }).index('by_user', ['userId']),

  /**
   * Resumable onboarding progress. Holds only enumerated answer codes and
   * indices (see src/lib/onboarding/draft.ts); interview free text stays in
   * aiJobs. One row per user, deleted when onboarding completes or is skipped.
   */
  onboardingDrafts: defineTable({
    userId: v.id('users'),
    mode: v.union(v.literal('quick'), v.literal('interview')),
    step: v.union(v.literal('quickMode'), v.literal('aspirations'), v.literal('addFirstJob')),
    quickModeAnswers: v.record(v.string(), v.string()),
    aspirationAnswers: v.record(v.string(), v.string()),
    currentQuickIndex: v.number(),
    currentAspirationIndex: v.number(),
    updatedAt: v.number(),
  }).index('by_user', ['userId']),

  /**
   * User onboarding profiles - AI-generated summary from conversational interview.
   * Used to personalize AI prompts across all tools.
   */
  userProfiles: defineTable({
    userId: v.id('users'),
    summary: v.string(),
    structuredProfile: v.optional(
      v.object({
        sector: v.optional(v.string()),
        seniorityLevel: v.optional(v.string()),
        yearsOfExperience: v.optional(v.number()),
        primaryObjective: v.optional(v.string()),
        painPoints: v.optional(v.array(v.string())),
        jobSearchStatus: v.optional(v.string()),
        keySkills: v.optional(v.array(v.string())),
        targetRole: v.optional(v.string()),
        aspirations: v.optional(
          v.object({
            trackPreference: v.optional(v.string()),
            targetRole: v.optional(v.string()),
            targetSeniority: v.optional(v.string()),
          }),
        ),
        onboardingMode: v.optional(v.string()),
      }),
    ),
    rawResponses: v.array(
      v.object({
        question: v.string(),
        response: v.string(),
        responseMethod: v.string(), // 'voice' | 'text'
      }),
    ),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index('by_user', ['userId']),

  /**
   * Error logs - automatic error capture for debugging.
   * Captures detailed context when features fail.
   */
  errorLogs: defineTable({
    feature: v.string(), // 'cvRoast', 'salary', 'linkedin'
    errorType: v.string(), // 'parse_error', 'api_error', 'ai_error', 'validation_error'
    errorMessage: v.string(),
    errorStack: v.optional(v.string()),

    // Account ID is derived by Convex; reports never store email or career files.
    userId: v.optional(v.id('users')),

    // Request context
    cvFileSize: v.optional(v.number()),
    cvFileType: v.optional(v.string()),
    cvContentLength: v.optional(v.number()),
    brutalityLevel: v.optional(v.string()),

    // Browser context
    browserInfo: v.object({
      userAgent: v.string(),
      platform: v.string(),
      language: v.string(),
      viewportWidth: v.number(),
      viewportHeight: v.number(),
      deviceMemory: v.optional(v.number()),
      hardwareConcurrency: v.optional(v.number()),
      connectionType: v.optional(v.string()),
    }),

    // Timing
    pageUrl: v.string(),
    timestamp: v.number(),

    // Phase where it failed
    phase: v.string(), // 'pdf_parse', 'image_extract', 'api_call', 'response_parse'

    // Status for admin review
    status: v.union(v.literal('new'), v.literal('reviewed'), v.literal('resolved')),
  })
    .index('by_feature_status', ['feature', 'status'])
    .index('by_status', ['status'])
    .index('by_timestamp', ['timestamp'])
    .index('by_user', ['userId']),

  /**
   * Enterprise leads - B2B contact form submissions.
   */
  enterpriseLeads: defineTable({
    companyName: v.string(),
    contactName: v.string(),
    email: v.string(),
    teamSize: v.string(),
    message: v.optional(v.string()),
    status: v.union(v.literal('new'), v.literal('contacted'), v.literal('closed')),
    createdAt: v.number(),
  })
    .index('by_created', ['createdAt'])
    .index('by_email', ['email'])
    .index('by_status', ['status']),

  /**
   * Career diagnostic leads (B2C lead magnet at /diagnostico, short form, and
   * /diagnostico/completo, long form; `formVersion` tells them apart), written only by
   * `careerDiagnosticLeads.submit` through /api/career-diagnostic. A repeat
   * submission adds a row, so the history is kept. Segment, score,
   * classification, second brake and salary gap are recomputed on the server
   * from `answers` (one row per picked option, so multi-select repeats a
   * questionId).
   */
  careerDiagnosticLeads: defineTable({
    name: v.string(),
    email: v.string(),
    linkedinUrl: v.optional(v.string()),
    formVersion: v.string(),
    answers: careerDiagnosticAnswersValidator,
    segment: careerDiagnosticSegmentValidator,
    score: v.number(),
    maxScore: v.number(),
    classification: careerDiagnosticClassificationValidator,
    nextStep: careerDiagnosticNextStepValidator,
    /** Long form only: the extra block shown under the result. */
    secondBrake: v.optional(careerDiagnosticSecondBrakeValidator),
    /** Long form only: euros a year between the target and current salary bands, when positive. */
    salaryGap: v.optional(v.number()),
    /** Long form P12, trimmed, at most 280 characters. Never sent to analytics. */
    freeText: v.optional(v.string()),
    origin: careerDiagnosticOriginValidator,
    /** When the lead submitted under the privacy notice (`consentVersion`) for the report. */
    consentAt: v.number(),
    consentVersion: v.string(),
    /** Optional marketing emails: set (with its version) only when the lead ticked the box. */
    marketingOptIn: v.optional(v.boolean()),
    marketingConsentVersion: v.optional(v.string()),
    locale: v.string(),
    status: careerDiagnosticLeadStatusValidator,
    adminNotes: v.optional(v.string()),
    reportEmailSentAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index('by_email', ['email'])
    .index('by_createdAt', ['createdAt'])
    .index('by_segment', ['segment'])
    .index('by_status', ['status']),

  /**
   * Anonymous conversion funnel (audit CONV-01): one counter per UTC day and
   * step, no user id or personal data. Written by convex/funnelCounts.ts.
   */
  funnelDailyCounts: defineTable({
    day: v.string(),
    step: funnelStepValidator,
    count: v.number(),
  }).index('by_day_step', ['day', 'step']),

  /**
   * Anonymous career diagnostic funnel: one counter per UTC day, step, form
   * and traffic source label (`diagnosticSourceLabel`). No email, IP or
   * answers. Written by convex/diagnosticFunnel.ts.
   */
  diagnosticFunnelDailyCounts: defineTable({
    day: v.string(),
    step: v.union(v.literal('started'), v.literal('completed')),
    form: v.union(v.literal('short'), v.literal('long')),
    source: v.string(),
    count: v.number(),
  })
    .index('by_day', ['day'])
    .index('by_key', ['day', 'step', 'form', 'source']),

  /** Dedupe keys for purchase_completed (one per checkout session), kept 90 days. */
  funnelPurchaseMarks: defineTable({
    stripeCheckoutSessionId: v.string(),
    createdAt: v.number(),
  })
    .index('by_session', ['stripeCheckoutSessionId'])
    .index('by_created', ['createdAt']),

  /**
   * Admin feature funnel: one counter per UTC day, feature and event, kept
   * by convex/featureEvents.ts (`track` and the one-off `rebuildDailyCounts`).
   * No user id: anonymous aggregates, kept after the events are swept.
   */
  featureEventDailyCounts: defineTable({
    day: v.string(),
    feature: v.string(),
    event: v.string(),
    count: v.number(),
  }).index('by_key', ['day', 'feature', 'event']),

  /**
   * Feature funnel events - tracks started/completed/error per feature.
   * Used for conversion analytics in admin dashboard.
   */
  featureEvents: defineTable({
    feature: v.string(),
    event: v.string(),
    userId: v.optional(v.id('users')),
    /** Legacy free text (older rows) and jobSearch allowlisted props only. */
    metadata: v.optional(v.string()),
    source: v.optional(v.union(v.literal('web'), v.literal('mcp'))),
    createdAt: v.number(),
  })
    .index('by_created', ['createdAt'])
    .index('by_user', ['userId']),

  /**
   * Job-search v2 per-user state, one row per user created lazily: next-step
   * actions dismissed with "Ya lo hice". Holds no free text.
   */
  jobSearchPreferences: defineTable({
    userId: v.id('users'),
    dismissedActions: v.array(v.object({ key: v.string(), at: v.number() })),
    /** User-edited weekly goals; absent means the profile defaults (lib/weeklyPlan.ts). */
    weeklyGoals: v.optional(v.array(v.object({ type: v.string(), target: v.number() }))),
    /** Manual check-offs for goals with no product signal (networking), per week. */
    manualProgress: v.optional(v.array(v.object({ weekStart: v.number(), type: v.string(), count: v.number() }))),
    /** Goals and streak weeks already celebrated/recorded, as `<weekStart>:<goal>` keys. */
    celebrated: v.optional(v.array(v.string())),
    /** One-click unsubscribe from job-search reminder emails. */
    remindersOptOut: v.optional(v.boolean()),
    /**
     * Set with `remindersOptOut` when Resend reported a job-search email as
     * spam, a permanent bounce or suppressed (lib/jobSearchOptOut.ts), with
     * the address that failed. Turning reminders back on does not clear it:
     * an admin's `newsletterCampaign.liftSuppression` of that address (or of
     * the account's current one) does, and a renewed newsletter opt-in from
     * it lifts a bounce. It blocks reminders only while it names the
     * account's current address.
     */
    remindersSuppressedAt: v.optional(v.number()),
    remindersSuppressedReason: v.optional(
      v.union(v.literal('bounced'), v.literal('suppressed'), v.literal('complained')),
    ),
    remindersSuppressedEmail: v.optional(v.string()),
    lastWeeklyEmailFor: v.optional(v.number()),
    lastSeenAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_user', ['userId'])
    .index('by_remindersSuppressedEmail', ['remindersSuppressedEmail'])
    // The Monday plan reads only users seen in the last 30 days.
    .index('by_lastSeenAt', ['lastSeenAt']),

  /**
   * Laura check-ins: a user reached a milestone (first interview, an offer) or
   * went quiet during an active search. Written until coaching ended
   * (24/11/2026); nothing creates or reads them now. Kept for the account
   * export and deletion (lib/accountData.ts).
   */
  lauraCheckIns: defineTable({
    userId: v.id('users'),
    kind: v.union(v.literal('first_interview'), v.literal('offer'), v.literal('inactive')),
    jobApplicationId: v.optional(v.id('jobApplications')),
    status: v.union(v.literal('new'), v.literal('handled')),
    createdAt: v.number(),
    handledAt: v.optional(v.number()),
    notifiedAt: v.optional(v.number()),
  })
    .index('by_user', ['userId'])
    .index('by_status_createdAt', ['status', 'createdAt']),

  /**
   * Coaching sessions with Laura requested in-app until coaching ended
   * (24/11/2026). Kept for the refund of those purchases (withdrawals.ts),
   * the account export and deletion. Included sessions per plan live in
   * lib/coachingSessions.ts.
   */
  coachingSessionRequests: defineTable({
    userId: v.id('users'),
    planCode: v.string(),
    durationMinutes: v.number(),
    /** Subscription the request counts against (its start bounds the window). */
    subscriptionId: v.optional(v.id('billingSubscriptions')),
    status: v.union(v.literal('requested'), v.literal('done'), v.literal('cancelled')),
    requestedAt: v.number(),
    completedAt: v.optional(v.number()),
    completedBy: v.optional(v.id('users')),
    notifiedAt: v.optional(v.number()),
  })
    .index('by_user', ['userId'])
    .index('by_status_requestedAt', ['status', 'requestedAt']),

  /**
   * User achievements - gamification badges unlocked by users.
   * Idempotent via by_user_badge index.
   */
  userAchievements: defineTable({
    userId: v.id('users'),
    badgeId: v.string(),
    unlockedAt: v.number(),
  })
    .index('by_user', ['userId'])
    .index('by_user_badge', ['userId', 'badgeId']),

  /**
   * Durable career milestone instances. Legacy rows have only key/source and
   * remain valid until they are lazily adopted by a configured template.
   */
  userMilestones: defineTable({
    userId: v.id('users'),
    key: v.optional(legacyMilestoneKeyValidator),
    type: v.optional(milestoneTypeValidator),
    templateId: v.optional(v.id('milestoneTemplates')),
    organizationId: v.optional(v.id('organizations')),
    cohortId: v.optional(v.id('cohorts')),
    status: storedMilestoneStatusValidator,
    source: milestoneSourceValidator,
    evidenceType: v.optional(milestoneEvidenceTypeValidator),
    evidenceNote: v.optional(v.string()),
    evidenceValue: v.optional(v.string()),
    startedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    waivedAt: v.optional(v.number()),
    updatedBy: v.optional(v.id('users')),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index('by_user', ['userId'])
    .index('by_user_key', ['userId', 'key'])
    .index('by_user_key_scope_updatedAt', ['userId', 'key', 'organizationId', 'cohortId', 'templateId', 'updatedAt']),

  /**
   * Minimal transition history for milestone changes. Evidence content is not
   * copied into the audit row; only its type is retained.
   */
  milestoneAuditEvents: defineTable({
    userMilestoneId: v.id('userMilestones'),
    templateId: v.optional(v.id('milestoneTemplates')),
    userId: v.id('users'),
    organizationId: v.optional(v.id('organizations')),
    cohortId: v.optional(v.id('cohorts')),
    actorUserId: v.id('users'),
    actorRole: milestoneAuditActorRoleValidator,
    event: milestoneAuditEventValidator,
    fromStatus: v.optional(milestoneProgressStatusValidator),
    toStatus: milestoneProgressStatusValidator,
    source: milestoneSourceValidator,
    evidenceType: v.optional(milestoneEvidenceTypeValidator),
    at: v.number(),
  })
    .index('by_user', ['userId'])
    .index('by_user_milestone', ['userMilestoneId'])
    .index('by_organization', ['organizationId'])
    .index('by_at', ['at']),

  /**
   * OAuth 2.1 authorization-server state for the admin MCP server (/api/mcp).
   * Lets the Claude app connect via OAuth instead of a static bearer header.
   * All four tables hold short-lived or revocable state; crons sweep expired rows.
   */

  // Dynamically-registered OAuth clients (RFC 7591). Claude registers itself
  // here on first connect. Public/native clients carry no secret.
  oauthClients: defineTable({
    clientId: v.string(),
    clientSecretHash: v.optional(v.string()),
    redirectUris: v.array(v.string()),
    clientName: v.optional(v.string()),
    tokenEndpointAuthMethod: v.string(), // 'none' | 'client_secret_post'
    createdAt: v.number(),
    // Registrations made after 2026-10-09 carry this until their first token
    // exchange; `cleanupExpired` deletes the ones never used by then. Older rows
    // have no value and are never swept.
    unusedExpiresAt: v.optional(v.number()),
  })
    .index('by_clientId', ['clientId'])
    .index('by_unusedExpiresAt', ['unusedExpiresAt']),

  // Validated /authorize requests, parked across the login+consent page hop so
  // the consent UI carries only an opaque id and never re-validates client input.
  oauthAuthRequests: defineTable({
    requestId: v.string(),
    clientId: v.string(),
    redirectUri: v.string(),
    codeChallenge: v.string(),
    codeChallengeMethod: v.string(), // 'S256'
    scope: v.optional(v.string()),
    state: v.optional(v.string()),
    resource: v.optional(v.string()),
    expiresAt: v.number(),
  })
    .index('by_requestId', ['requestId'])
    .index('by_expiresAt', ['expiresAt']),

  // Short-lived (~60s), single-use authorization codes. `role` is derived
  // server-side at mint time and frozen here.
  oauthAuthCodes: defineTable({
    codeHash: v.string(),
    clientId: v.string(),
    userId: v.id('users'),
    role: v.string(),
    codeChallenge: v.string(),
    codeChallengeMethod: v.string(),
    redirectUri: v.string(),
    scope: v.optional(v.string()),
    resource: v.optional(v.string()),
    used: v.boolean(),
    expiresAt: v.number(),
  })
    .index('by_codeHash', ['codeHash'])
    .index('by_expiresAt', ['expiresAt'])
    .index('by_user', ['userId']),

  /**
   * Audit trail for destructive staff MCP calls, sensitive B2B student reads,
   * and staff student-progress reads (admin.getStudentProgressReport, from the
   * dashboard or the MCP). Read via the admin-only audit_list tool.
   */
  mcpAuditLog: defineTable({
    tool: v.string(),
    role: v.string(),
    userId: v.optional(v.id('users')),
    argsSummary: v.string(),
    organizationId: v.optional(v.id('organizations')),
    studentUserIds: v.optional(v.array(v.id('users'))),
    enrollmentIds: v.optional(v.array(v.id('cohortEnrollments'))),
    isError: v.boolean(),
    at: v.number(),
  })
    .index('by_at', ['at'])
    .index('by_tool', ['tool']),

  // Issued access + refresh tokens (opaque; only hashes stored). Refresh rotation
  // inserts a new row and marks the parent revoked; revocation is instant.
  oauthTokens: defineTable({
    accessTokenHash: v.string(),
    refreshTokenHash: v.string(),
    clientId: v.string(),
    userId: v.id('users'),
    role: v.string(),
    scope: v.optional(v.string()),
    accessExpiresAt: v.number(),
    refreshExpiresAt: v.number(),
    revoked: v.boolean(),
    /** When a refresh rotation revoked this row; starts the reuse grace window. */
    revokedAt: v.optional(v.number()),
    rotatedFrom: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index('by_accessTokenHash', ['accessTokenHash'])
    .index('by_refreshTokenHash', ['refreshTokenHash'])
    .index('by_refreshExpiresAt', ['refreshExpiresAt'])
    .index('by_user', ['userId'])
    // Refresh-token reuse revokes the whole grant (user + client).
    .index('by_user_client', ['userId', 'clientId']),
});

// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ACCOUNT_TABLES } from '../../../convex/lib/accountData';

/**
 * `ACCOUNT_TABLES` positions are persisted in export and erasure cursors
 * (`tableIndex`), so a paused export or deletion resumes on the same table
 * after a release. This pin is the protocol: a slot keeps its table or
 * becomes `null` when the table is retired, a `null` slot is never reused,
 * and new tables are appended. Append new tables here too.
 */
// prettier-ignore
const PINNED: readonly (string | null)[] = [
  'authSessions', 'authRefreshTokens', 'authAccounts', 'authVerificationCodes', 'authVerifiers',
  'authRateLimits', 'oauthTokens', 'oauthAuthCodes', 'oauthClients', 'oauthAuthRequests', 'aiJobs',
  'aiUsageReservations', 'cvRoasts', 'salaryAnalyses', 'linkedinReviews', 'coverLetters', 'generatedResumes',
  'resumeDocuments', 'resumeAssists', 'resumeMaterials', 'mockInterviews', 'voiceInterviewSessions',
  'audioOwners', 'jobApplications', 'networkingContacts', 'jobFitResults', 'selfMaps', 'targetRoles',
  'dailyOfferPicks', 'onboardingDrafts', 'userProfiles', 'jobSearchPreferences', 'lauraCheckIns',
  'coachingSessionRequests', 'userAchievements', 'userAcquisition', 'featureEvents', 'userLimits',
  'stripeCustomers', 'billingSubscriptions', 'voucherRedemptions', 'billingPaymentReversals', 'billingEvents',
  'organizations', 'organizationMemberships', 'cohorts', 'cohortEnrollments', 'milestoneTemplates',
  'userMilestones', 'milestoneAuditEvents', 'organizationProgressConsents', 'organizationProgressPrivacyState',
  'organizationProgressConsentEvents', 'organizationProgressReadAudit', 'mcpAuditLog', 'newsletterSubscribers',
  'newsletterConfirmTokens', 'newsletterUnsubscribeTokens', 'resourceDownloads', 'feedback', 'enterpriseLeads',
  'careerDiagnosticLeads', 'whitelistedEmails', null, 'errorLogs', null, 'resourceFiles', 'newsletterEditions',
  'settings', 'staff', 'tableCounts', 'ipRateLimits', 'funnelDailyCounts', 'featureEventDailyCounts',
  'diagnosticFunnelDailyCounts', 'funnelPurchaseMarks', 'aiSpendDaily', 'ttsCache', 'jobPostings',
  'jobPostingDetails', 'asrEvalSamples', 'users', 'timedLicenseRedemptions', 'timedLicenses',
  'purchaseConfirmations', 'withdrawalRequests', 'newsletterAutomations', 'newsletterWebhookEvents',
  'opsHealth', 'scheduledInactiveRuns', 'opsAlerts', 'jobApplicationDetails', 'timedLicenseSeats',
  'resourceDownloadCounts',
];

describe('ACCOUNT_TABLES cursor ordinals', () => {
  it('only appends, and retires a table by nulling its slot', () => {
    expect(ACCOUNT_TABLES.length, 'never remove a slot; set it to null').toBeGreaterThanOrEqual(PINNED.length);
    const moved = PINNED.flatMap((pinned, index) => {
      const current = ACCOUNT_TABLES[index];
      if (current === pinned || (pinned !== null && current === null)) return [];
      return [`${index}: pinned ${String(pinned)}, now ${String(current)}`];
    });
    expect(moved, 'reordered or reused ordinals break paused exports and deletions').toEqual([]);
  });

  it('lists each table once', () => {
    const names = ACCOUNT_TABLES.filter((table): table is NonNullable<typeof table> => table !== null);
    expect(names.length).toBe(new Set(names).size);
  });

  it('has every current slot pinned (append new tables to PINNED)', () => {
    expect(ACCOUNT_TABLES.length).toBe(PINNED.length);
  });
});

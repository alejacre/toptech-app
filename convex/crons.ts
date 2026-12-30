import { cronJobs } from 'convex/server';
import { internal } from './_generated/api';

const crons = cronJobs();

// Run weekly (Sunday 3:10 AM UTC) in report-only mode. The paginated cleanup
// action defaults to dry-run; destructive execution is a manual, backup-gated
// action.
crons.weekly(
  'audit orphaned files',
  { dayOfWeek: 'sunday', hourUTC: 3, minuteUTC: 10 },
  internal.cleanup.cleanupOrphanedFiles,
  {},
);

// Run hourly - cleanup expired IP rate limit entries
crons.hourly('cleanup expired rate limits', { minuteUTC: 30 }, internal.ipRateLimit.cleanupExpired);

// Every 2 minutes - fail AI jobs hard-killed mid-flight so the client stops spinning
crons.interval('fail stuck ai jobs', { minutes: 2 }, internal.aiJobs.failStuckJobs);

// Every 5 minutes - release quota slots abandoned by terminated MCP requests
crons.interval('cleanup expired AI usage reservations', { minutes: 5 }, internal.aiUsageReservations.cleanupExpired);

// Every 30 minutes - recover diagnostic follow-ups whose job never ran or never finished
crons.interval(
  'recover diagnostic follow-ups',
  { minutes: 30 },
  internal.newsletterCampaign.sweepDiagnosticFollowUps,
  {},
);

// Check every 5 minutes for scheduled newsletters to send
crons.interval('check scheduled newsletters', { minutes: 5 }, internal.newsletterEditions.checkScheduled);

// Run daily at 8:00 AM UTC (10:00 AM Madrid) - error digest email
crons.daily('send error digest', { hourUTC: 8, minuteUTC: 0 }, internal.sendErrorDigest.sendDigest);

// Daily 05:00 UTC - "5 offers a day": read the curated employers' public job
// boards, then propose each user's offers. No-op unless DAILY_OFFERS_ENABLED.
crons.daily('ingest daily job offers', { hourUTC: 5, minuteUTC: 0 }, internal.dailyOffers.ingestAll, {});
crons.daily('cleanup stale daily offers', { hourUTC: 4, minuteUTC: 50 }, internal.dailyOffers.cleanupStale, {});

// Daily retention sweeps - keep unbounded tables from growing forever
crons.daily('cleanup old error logs', { hourUTC: 4, minuteUTC: 0 }, internal.errorLogs.cleanupOld);
crons.daily('cleanup expired authentication', { hourUTC: 4, minuteUTC: 5 }, internal.authRetention.purgeExpired, {
  dryRun: false,
});
crons.daily('cleanup old feature events', { hourUTC: 4, minuteUTC: 10 }, internal.featureEvents.cleanupOld);
crons.daily('cleanup funnel purchase marks', { hourUTC: 4, minuteUTC: 12 }, internal.funnelCounts.cleanupPurchaseMarks);
crons.daily(
  'cleanup expired unsubscribe tokens',
  { hourUTC: 4, minuteUTC: 15 },
  internal.newsletterEditions.cleanupExpiredTokens,
);
crons.daily(
  'cleanup resend webhook dedupe keys',
  { hourUTC: 4, minuteUTC: 17 },
  internal.resendWebhook.pruneEvents,
  {},
);
crons.daily(
  'cleanup expired newsletter confirm tokens',
  { hourUTC: 4, minuteUTC: 20 },
  internal.newsletter.cleanupExpiredConfirmTokens,
);

// Daily - GDPR retention (periods: convex/lib/tables.ts): strip stale Stripe payloads,
// delete AI jobs after 12 months and feedback, resource downloads, B2B leads
// and career diagnostic leads after 24 months. Chains bounded batches until any backlog is drained.
crons.daily('retention sweep', { hourUTC: 4, minuteUTC: 45 }, internal.retention.sweep, {});
// Daily - delete recorded onboarding answers left after their transcription
// (failed Whisper calls, and audio stored before it was deleted on success).
crons.daily('purge stale recorded audio', { hourUTC: 4, minuteUTC: 30 }, internal.audioOwnership.purgeStaleAudio, {});
// Uploads no table references: recordings that never got an ownership claim
// (refused reserve, abandoned before transcription) are deleted after 1 h. CV
// files, page images, screenshots or avatars never attached are only reported
// after 24 h until the `cleanup.purgeUnreferencedUploads` setting is true.
crons.daily('purge unreferenced uploads', { hourUTC: 4, minuteUTC: 45 }, internal.cleanup.purgeUnreferencedUploads, {
  dryRun: false,
});
// Daily - store `expired` on billing rows whose access already ended at read
// time (one-off past expiry, recurring past period end plus grace).
crons.daily(
  'expire lapsed billing subscriptions',
  { hourUTC: 4, minuteUTC: 30 },
  internal.billing.expireLapsedSubscriptions,
);

// Every 10 minutes - sweep expired OAuth auth codes/requests + dead tokens
// (codes live ~60s, so a frequent sweep keeps the table tiny).
crons.interval('cleanup expired oauth state', { minutes: 10 }, internal.oauth.cleanupExpired);

// Daily - drop MCP audit log rows older than 180 days; the mutation chains
// bounded batches until any accumulated backlog is drained.
crons.daily('cleanup old mcp audit logs', { hourUTC: 5, minuteUTC: 0 }, internal.mcpAudit.cleanupOld);

// Daily - scrub terminal AI prompts and both finalized and never-finalized MCP
// payloads after 30 days. The mutation chains indexed batches of at most ten
// large jobs until the backlog is drained.
crons.daily(
  'cleanup retained ai job payloads',
  { hourUTC: 5, minuteUTC: 15 },
  internal.aiJobs.cleanupFinalizedMcpContext,
);

// Job-search reminders. Each run is a no-op unless JOB_SEARCH_EMAILS_ENABLED is
// `true` (and JOB_SEARCH_EMAILS_ALLOWLIST, when set, limits recipients).
// Monday 06:00 UTC = 07:00/08:00 Madrid: the weekly plan.
crons.weekly(
  'job search weekly plan email',
  { dayOfWeek: 'monday', hourUTC: 6, minuteUTC: 0 },
  internal.sendJobSearchEmails.runWeeklyPlan,
  {},
);
// Daily 08:30 UTC: follow-up nudges 7 days after applying with no update.
crons.daily(
  'job search follow-up nudges',
  { hourUTC: 8, minuteUTC: 30 },
  internal.sendJobSearchEmails.runFollowUps,
  {},
);
// Hourly: interview reminders 48 h ahead.
crons.hourly(
  'job search interview reminders',
  { minuteUTC: 40 },
  internal.sendJobSearchEmails.runInterviewReminders,
  {},
);

// Daily 07:15 UTC: next actions due in the next 36 h (live tracker).
crons.daily(
  'job search deadline reminders',
  { hourUTC: 7, minuteUTC: 15 },
  internal.sendJobSearchEmails.runDeadlineReminders,
  {},
);
// Hourly: thank-you note 2 to 26 h after an interview (live tracker).
crons.hourly(
  'job search thank-you reminders',
  { minuteUTC: 50 },
  internal.sendJobSearchEmails.runThankYouReminders,
  {},
);

// Hourly: the Resend send key still works; if not, an alert email goes out on a separate key and domain.
crons.hourly('resend send key health', { minuteUTC: 5 }, internal.resendHealth.check, {});

// Public download counts (resourceFiles.downloads) follow the exact counters once an hour.
crons.hourly('sync public download counts', { minuteUTC: 20 }, internal.resourceFiles.syncPublicDownloads, {});

// Every 30 minutes: retry failed campaign editions and email the owner about any new problem.
crons.interval('campaign watch', { minutes: 30 }, internal.campaignWatch.check, {});

export default crons;

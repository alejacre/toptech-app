/**
 * Deployment settings every email sender reads: which deployment this is,
 * the app URL the links point to and the sender addresses. Callers that need
 * another environment (tests, previews) pass it.
 */
import { env as generatedEnv } from '../../_generated/server';

export type EmailEnv = Readonly<Record<string, string | undefined>>;

/** The generated `env` is `process.env` at runtime; reading it here keeps `no-process-env` clean. */
export function runtimeEnv(): EmailEnv {
  return generatedEnv as EmailEnv;
}

const PRODUCTION_CLOUD_URL = 'https://happy-animal-123.convex.cloud';

/** The production Convex deployment (`prod:happy-animal-123`) sets this cloud URL; dev and tests do not. */
export function isProductionDeployment(env: EmailEnv = runtimeEnv()): boolean {
  return env.CONVEX_CLOUD_URL === PRODUCTION_CLOUD_URL;
}

/** Base URL of the web app the links in an email open, without a trailing slash. */
export function appUrl(env: EmailEnv = runtimeEnv()): string {
  return (env.NEXT_PUBLIC_APP_URL || env.SITE_URL || 'https://www.toptech.es').replace(/\/+$/, '');
}

export interface UnsubscribeLinks {
  /** Confirmation page, linked from the email body (opening it changes nothing). */
  page: string;
  /** RFC 8058 one-click POST target for the List-Unsubscribe header. */
  oneClick: string;
}

export function unsubscribeLinks(baseUrl: string, token: string): UnsubscribeLinks {
  const query = `token=${encodeURIComponent(token)}`;
  return { page: `${baseUrl}/unsubscribe?${query}`, oneClick: `${baseUrl}/api/unsubscribe?${query}` };
}

/** The Resend key of this deployment; an empty value counts as unset. */
export function resendApiKey(env: EmailEnv = runtimeEnv()): string | undefined {
  return env.RESEND_API_KEY || undefined;
}

/**
 * The address people can answer (Resend Insight "Don't use no-reply"): the
 * public contact inbox on toptech.es, which receives mail (Hostinger MX). The
 * domain stays toptech.es, so DKIM (`resend._domainkey`) and the `send.`
 * return path keep aligning with the From.
 */
export const REPLY_ADDRESS = 'admin@toptech.es';
/** Transactional emails (sign-in codes, invitations, purchase and withdrawal notices). */
export const TRANSACTIONAL_FROM_EMAIL = `TŌPTĒCH <${REPLY_ADDRESS}>`;
/** The career diagnostic report, sent in Laura's name. */
export const LAURA_FROM_EMAIL = `Laura de TŌPTĒCH <${REPLY_ADDRESS}>`;
/** Job-search reminders (weekly plan, follow-ups, interviews, deadlines, thank-you notes). */
export const JOB_SEARCH_FROM_EMAIL = `TŌPTĒCH <${REPLY_ADDRESS}>`;
/** Resend tag `stream` of job-search reminders, so the webhook can join their events (resendWebhook.ts). */
export const JOB_SEARCH_STREAM_TAG = 'job_search';
/** Career Drop and its double opt-in. */
export const NEWSLETTER_FROM_EMAIL = 'Career Drop by TŌPTĒCH <newsletter@toptech.es>';
/** Internal notices to the team (enterprise leads). */
export const TEAM_FROM_EMAIL = `TOPTECH <${REPLY_ADDRESS}>`;
/** Where internal notices about leads go. */
export const TEAM_INBOX_EMAIL = REPLY_ADDRESS;

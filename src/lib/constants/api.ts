/**
 * API and AI configuration constants. Relative imports only: Convex bundles the
 * AI feature modules that read `AI_CONFIG`.
 */

import { modelForTier, type ModelTier } from './ai-models';

/**
 * Output token budget per AI feature. The temperature is not here: no model the
 * registry runs takes sampling parameters (see `AI_SAMPLING_TEMPERATURE`).
 */
export const AI_CONFIG = {
  cvRoast: { maxTokens: 16384 },
  salary: { maxTokens: 4096 },
  linkedin: { maxTokens: 8192 },
  // Whole voice interview: per-question scores plus one rewritten answer.
  mockInterviewVoice: { maxTokens: 8192 },
  coverLetter: { maxTokens: 4096 },
  resumeBuilder: { maxTokens: 8192 },
  // Structured extraction of a whole CV; long CVs need room for every bullet.
  resumeExtract: { maxTokens: 8192 },
  // 1-3 short rewrites of one field; small and bounded on purpose.
  resumeAssist: { maxTokens: 1500 },
  // Up to 3 short questions before a rewrite.
  resumeQuestions: { maxTokens: 800 },
  onboardingFollowUp: { maxTokens: 1024 },
  onboardingProfile: { maxTokens: 2048 },
  jobFit: { maxTokens: 4096 },
  // 12-15 roles with skills, keywords, companies and contact titles each.
  selfMapping: { maxTokens: 12000 },
  extractJob: { maxTokens: 2048 },
} as const;

/** The model and tier a caller's plan runs; anything but the paid tier runs the free one. */
export function resolveModelForUser(entitlements: { modelTier?: ModelTier | null } | null | undefined): {
  model: string;
  tier: ModelTier;
} {
  const tier: ModelTier = entitlements?.modelTier === 'sonnet' ? 'sonnet' : 'haiku';
  return { model: modelForTier(tier), tier };
}

export const RATE_LIMITS = {
  default: {
    windowMs: 60 * 60 * 1000, // 1 hour
    maxRequests: 15,
  },
  // MCP end users (/api/mcp, OAuth without a staff role): per-USER (token is
  // stable), generous enough for an intensive legitimate session (many run_* +
  // tools/list on each reconnect) but a hard ceiling on abuse  -  a quota-exempt
  // (Elite/tester) account can't otherwise loop run_* and burn AI budget with no
  // cap, and coordinator roster reads stay bounded.
  mcpUser: {
    windowMs: 60 * 60 * 1000, // 1 hour
    maxRequests: 120,
  },
  // In-app assistant beta (/api/assistant and /api/assistant/action): each chat
  // turn is up to a few model calls, so this caps model spend per IP; the
  // actions it proposes still charge their own feature quota.
  assistant: {
    windowMs: 60 * 60 * 1000,
    maxRequests: 30,
  },
  // CSP violation reports (/api/csp-report): one noisy page can fire a report
  // per blocked resource, so the ceiling is above `default` while still capping
  // what a single IP can write into `errorLogs`.
  cspReport: {
    windowMs: 60 * 60 * 1000,
    maxRequests: 60,
  },
  // Anonymous pricing-view beacon (/api/funnel): a few views per visitor per
  // hour is normal; the cap stops one IP from inflating the funnel.
  funnelBeacon: {
    windowMs: 60 * 60 * 1000,
    maxRequests: 20,
  },
  /** Two beacons (start, completion) per diagnostic run. */
  diagnosticFunnelBeacon: {
    windowMs: 60 * 60 * 1000,
    maxRequests: 30,
  },
  // OAuth endpoints for MCP connectors (/api/oauth/*). Connector vendors
  // (claude.ai, ChatGPT) call from shared egress IPs, so one per-IP `default`
  // bucket would throttle every user of a vendor at once. The token endpoint is
  // budgeted per client_id + IP (one DCR registration per connection; the IP in
  // the key stops anyone who learns a public client_id from draining it) under
  // a high per-IP ceiling; register and revoke get higher per-IP caps.
  oauthTokenPerIp: {
    windowMs: 60 * 60 * 1000,
    maxRequests: 1000,
  },
  oauthTokenPerClient: {
    windowMs: 60 * 60 * 1000,
    maxRequests: 120,
  },
  oauthRegister: {
    windowMs: 60 * 60 * 1000,
    maxRequests: 200,
  },
  oauthRevoke: {
    windowMs: 60 * 60 * 1000,
    maxRequests: 300,
  },
  // Voice mock interview, per IP, on top of Convex's own caps (8 calls per user
  // per hour, 40 coach calls per call). The analyze route uses `default`.
  voiceSession: {
    windowMs: 60 * 60 * 1000,
    maxRequests: 20,
  },
  /** One request per candidate answer, across a few calls. */
  voiceCoach: {
    windowMs: 60 * 60 * 1000,
    maxRequests: 150,
  },
} as const;

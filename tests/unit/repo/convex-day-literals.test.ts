import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Day windows in Convex code come from one place: retention periods from the
 * table registry (`convex/lib/tables.ts`, `retentionDaysOf`) and other
 * durations from `DAY_MS` in `convex/lib/time.ts`. A new
 * `N * 24 * 60 * 60 * 1000` literal is a second copy of a period that drifts.
 *
 * ALLOWED only shrinks: when a file stops using the literal, lower or drop its
 * entry (the test fails while the allowance is larger than the use).
 */
const ALLOWED: Record<string, { count: number; reason: string }> = {
  'convex/mcpAudit.ts': { count: 1, reason: 'mcpAuditLog 180-day retention; move to retentionDays in tables.ts' },
  'convex/resendWebhook.ts': { count: 1, reason: 'duplicates newsletterWebhookEvents.retentionDays (30) in tables.ts' },
  'convex/newsletter.ts': { count: 1, reason: 'confirm-token grace period' },
  'convex/admin.ts': { count: 2, reason: 'admin stats windows (7 and 30 days), not retention' },
  'convex/withdrawals.ts': { count: 1, reason: 'day count in an error message' },
  'convex/oauth.ts': { count: 2, reason: 'refresh token and unused client TTLs' },
  'convex/lib/billingHelpers.ts': { count: 1, reason: 'unlimited-account ceiling window' },
  'convex/lib/weeklyPlan.ts': { count: 1, reason: 'WEEK_MS' },
  'convex/lib/networkingContactValidation.ts': { count: 1, reason: 'YEAR_MS validation bound' },
  'convex/lib/jobApplicationValidation.ts': { count: 1, reason: 'YEAR_MS validation bound' },
  'convex/lib/organizationInvitations.ts': { count: 1, reason: 'invitation TTL' },
  'convex/lib/unsubscribeTokens.ts': { count: 1, reason: 'unsubscribe token TTL' },
};

const ROOT = resolve(__dirname, '../../..');
const OWNERS = new Set(['convex/lib/time.ts', 'convex/lib/tables.ts']);
const DAY_LITERAL = /\b\d[\d_]*\s*\*\s*24\s*\*\s*60\s*\*\s*60\s*\*\s*1000\b|\b86_?400_?000\b/g;

function convexSources(dir = join(ROOT, 'convex'), out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (entry === '_generated' || entry === 'node_modules') continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) convexSources(path, out);
    else if (entry.endsWith('.ts') && !entry.endsWith('.d.ts')) out.push(path);
  }
  return out;
}

describe('Convex day windows', () => {
  it('use the table registry or DAY_MS instead of new day literals', () => {
    const found: Record<string, number> = {};
    for (const path of convexSources()) {
      const rel = relative(ROOT, path);
      if (OWNERS.has(rel)) continue;
      const count = readFileSync(path, 'utf8').match(DAY_LITERAL)?.length ?? 0;
      if (count > 0) found[rel] = count;
    }
    const over = Object.entries(found)
      .filter(([file, count]) => count > (ALLOWED[file]?.count ?? 0))
      .map(([file, count]) => `${file}: ${count}`);
    expect(over, 'use retentionDaysOf() from convex/lib/tables.ts or DAY_MS from convex/lib/time.ts').toEqual([]);
    const stale = Object.entries(ALLOWED)
      .filter(([file, { count }]) => (found[file] ?? 0) < count)
      .map(([file]) => file);
    expect(stale, 'shrink ALLOWED: these files use fewer day literals now').toEqual([]);
  });
});

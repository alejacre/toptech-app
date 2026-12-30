// @vitest-environment node
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';
import { JOB_SOURCES } from '../../../convex/lib/dailyOffers/sources';
import { feedUrl } from '../../../convex/lib/dailyOffers/ats';

// Daily offers read only reviewed public ATS boards and never submit anything
// to an employer (docs/job-sources-research.md: no portal scraping, no
// LinkedIn or Easy Apply automation, the user applies on the employer's page).

const REVIEWED_PROVIDERS = new Set(['greenhouse', 'lever', 'ashby']);
const ATS_HOSTS = /boards-api\.greenhouse\.io|api\.lever\.co|api\.ashbyhq\.com|greenhouse|lever\.co|ashbyhq/i;

describe('daily offers sources', () => {
  it('uses only reviewed ATS providers, each with a terms review reference', () => {
    expect(JOB_SOURCES.length).toBeGreaterThan(0);
    for (const source of JOB_SOURCES) {
      expect(REVIEWED_PROVIDERS.has(source.provider), `${source.provider}/${source.board}`).toBe(true);
      expect(source.termsReviewReference.trim(), `${source.provider}/${source.board}`).not.toBe('');
      expect(new URL(feedUrl(source)).protocol).toBe('https:');
    }
  });

  it('keeps ATS hosts out of the MCP tools', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/lib/mcp/user/daily-offers-tools.ts'), 'utf8');
    expect(source).not.toMatch(ATS_HOSTS);
  });

  it('names no job portal among the boards', () => {
    for (const source of JOB_SOURCES) {
      expect(`${source.board} ${source.company}`).not.toMatch(
        /linkedin|indeed|infojobs|welcome ?to ?the ?jungle|jooble/i,
      );
    }
  });

  it.each(['convex/dailyOffers.ts', 'convex/lib/dailyOffers/ats.ts', 'src/lib/mcp/user/daily-offers-tools.ts'])(
    '%s never sends a non-GET request',
    (file) => {
      const source = readFileSync(resolve(process.cwd(), file), 'utf8');
      expect(source).not.toMatch(/method:\s*['"`](POST|PUT|PATCH|DELETE)['"`]/i);
      expect(source).not.toMatch(/\bbody:\s*(JSON\.stringify|new FormData|new URLSearchParams)/);
    },
  );
});

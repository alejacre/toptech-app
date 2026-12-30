// @vitest-environment node
/**
 * Admin MCP parity guard at the Convex level (src/lib/mcp/admin-parity.ts): every
 * Convex function the admin UI calls is also called by an MCP tool (code under
 * src/lib/mcp, or a library the tools share with the admin API routes, listed
 * in SHARED_WITH_MCP), or is listed below with the tool that covers it or the
 * reason it needs none. A new admin panel that calls a new Convex function
 * therefore fails here until it gets an MCP tool (and its ADMIN_UI_PARITY row)
 * or a reason. Comments and type-only references (`typeof api.x.y`) do not
 * count as calls.
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../../../..');
const ADMIN_UI_DIRS = ['src/components/admin', 'src/app/[locale]/admin'];
const MCP_DIR = 'src/lib/mcp';
/** Libraries an MCP tool imports to make the Convex call for it. */
const SHARED_WITH_MCP = ['src/lib/billing/cancel-with-refund.ts'];

/** Admin UI calls that need no tool of their own, and why. */
const COVERED_ELSEWHERE: Record<string, string> = {
  'api.newsletter.subscribe': 'newsletter_update_subscribers (newsletter.bulkSubscribe)',
  'api.newsletter.unsubscribe': 'newsletter_update_subscribers (newsletter.bulkSubscribe)',
};

function callsIn(file: string): string[] {
  const code = readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
    .replace(/typeof\s+api\.\w+\.\w+/g, '');
  return [...code.matchAll(/\bapi\.\w+\.\w+/g)].map((match) => match[0]);
}

function sourcesUnder(dir: string): string[] {
  const abs = path.join(ROOT, dir);
  return readdirSync(abs, { recursive: true, encoding: 'utf8' })
    .filter((rel) => /\.tsx?$/.test(rel))
    .map((rel) => path.join(abs, rel));
}

describe('admin UI Convex functions', () => {
  const ui = new Set(ADMIN_UI_DIRS.flatMap(sourcesUnder).flatMap(callsIn));
  const mcp = new Set(
    [...sourcesUnder(MCP_DIR), ...SHARED_WITH_MCP.map((file) => path.join(ROOT, file))].flatMap(callsIn),
  );

  it('are each called by an MCP tool or covered elsewhere', () => {
    const missing = [...ui].filter((ref) => !mcp.has(ref) && !(ref in COVERED_ELSEWHERE)).sort();
    expect(missing).toEqual([]);
  });

  it('keeps the covered-elsewhere list to calls the admin UI still makes without a tool', () => {
    expect(Object.keys(COVERED_ELSEWHERE).filter((ref) => !ui.has(ref) || mcp.has(ref))).toEqual([]);
  });
});

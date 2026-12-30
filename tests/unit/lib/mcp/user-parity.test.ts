// @vitest-environment node
/**
 * User MCP parity guard (src/lib/mcp/user-parity.ts): every user-facing app
 * route and every API route a signed-in user triggers has a row in
 * USER_UI_PARITY, every tool a row names exists, and every registered user tool
 * is in a row (or is a supporting tool). A new page or route therefore fails
 * here until someone decides which tool covers it, why it stays on the web, or
 * that it is a gap.
 */
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getUserToolRegistry } from '@/lib/mcp/user/tool-registry';
import { SUPPORTING_TOOLS, USER_PARITY_GAPS, USER_UI_PARITY, USER_UI_PARITY_TOOL_NAMES } from '@/lib/mcp/user-parity';

const ROOT = path.resolve(__dirname, '../../../..');
const APP_DIR = path.join(ROOT, 'src/app/[locale]/(app)');
const API_DIR = path.join(ROOT, 'src/app/api');

/** Route keys of every file named `file` under `dir`, as `/a/[id]`. */
function routesUnder(dir: string, file: string, prefix: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((rel) => path.basename(rel) === file)
    .map((rel) => `${prefix}/${path.dirname(rel).split(path.sep).join('/')}`.replace(/\/\.$/, ''))
    .sort();
}

/** API routes no signed-in user drives as a product capability, and why. */
const NON_USER_API_ROUTES: Record<string, string> = {
  '/api/[transport]': 'The MCP endpoint itself.',
  '/api/auth/[...path]': 'Auth internals (Convex Auth proxy).',
  '/api/oauth/authorize': 'OAuth server for MCP clients.',
  '/api/oauth/authorize/decision': 'OAuth server for MCP clients.',
  '/api/oauth/register': 'OAuth server for MCP clients.',
  '/api/oauth/revoke': 'OAuth server for MCP clients.',
  '/api/oauth/token': 'OAuth server for MCP clients.',
  '/api/admin/billing/cancel-with-refund': 'Staff only (admin MCP).',
  '/api/admin/clarity': 'Staff only (admin MCP).',
  '/api/billing/webhook': 'Stripe webhook.',
  '/api/csp-report': 'Browser CSP telemetry.',
  '/api/error-log': 'Client error telemetry.',
  '/api/funnel': 'Anonymous funnel beacon.',
  '/api/career-diagnostic': 'Anonymous public lead form.',
  '/api/career-diagnostic/funnel': 'Anonymous funnel beacon.',
  '/api/enterprise-lead': 'Anonymous public B2B contact form.',
  '/api/unsubscribe': 'One-click unsubscribe link from emails.',
};

const parityRoutes = new Set(USER_UI_PARITY.map((entry) => entry.route));
const registry = getUserToolRegistry();

describe('USER_UI_PARITY', () => {
  it('has a row for every app route', () => {
    const missing = routesUnder(APP_DIR, 'page.tsx', '').filter((route) => !parityRoutes.has(route));
    expect(missing).toEqual([]);
  });

  it('has a row for every user API route, or an explicit non-user reason', () => {
    const missing = routesUnder(API_DIR, 'route.ts', '/api').filter(
      (route) => !parityRoutes.has(route) && !(route in NON_USER_API_ROUTES),
    );
    expect(missing).toEqual([]);
  });

  it('names only routes that exist, and keeps non-user routes out of the contract', () => {
    const real = new Set([...routesUnder(APP_DIR, 'page.tsx', ''), ...routesUnder(API_DIR, 'route.ts', '/api')]);
    expect([...parityRoutes].filter((route) => !real.has(route))).toEqual([]);
    expect(Object.keys(NON_USER_API_ROUTES).filter((route) => !real.has(route) || parityRoutes.has(route))).toEqual([]);
  });

  it('names only registered user tools', () => {
    const named = [...USER_UI_PARITY_TOOL_NAMES, ...SUPPORTING_TOOLS];
    expect(named.filter((name) => !registry.has(name))).toEqual([]);
  });

  it('maps every registered user tool to a row or the supporting list', () => {
    const covered = new Set([...USER_UI_PARITY_TOOL_NAMES, ...SUPPORTING_TOOLS]);
    expect([...registry.keys()].filter((name) => !covered.has(name))).toEqual([]);
    expect(SUPPORTING_TOOLS.filter((name) => USER_UI_PARITY_TOOL_NAMES.has(name))).toEqual([]);
  });

  it('gives every row exactly one kind of coverage, never an empty one', () => {
    const malformed = USER_UI_PARITY.filter((entry) => {
      const kinds = ['tools', 'excluded', 'gap'].filter((key) => key in entry);
      const empty =
        ('tools' in entry && entry.tools.length === 0) ||
        ('excluded' in entry && !entry.excluded.trim()) ||
        ('gap' in entry && !entry.gap.trim());
      return kinds.length !== 1 || empty;
    });
    expect(malformed).toEqual([]);
  });

  it('does not repeat a route/capability pair', () => {
    const keys = USER_UI_PARITY.map(({ route, capability }) => `${route}:${capability}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('pins the known gaps (close one by mapping it to its new tool; open one only on purpose)', () => {
    expect(USER_PARITY_GAPS.map(({ route, capability }) => `${route}: ${capability}`)).toEqual([]);
  });
});

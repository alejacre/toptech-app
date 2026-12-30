import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';
import prettierConfig from 'eslint-config-prettier';
import convexPlugin from '@convex-dev/eslint-plugin';
import vitest from '@vitest/eslint-plugin';
import playwright from 'eslint-plugin-playwright';

// Findings that predate a rule live in eslint-suppressions.json as a count per
// file and rule. Going over a count fails, and so does going under it until
// `bun lint --no-script --prune-suppressions` lowers it; prune right after a fix so a new
// finding cannot take the freed slot. Never add entries by hand or with
// `--suppress-all`; fix the code instead.
const SHARED_IMPORT_BANS = [
  {
    group: ['@anthropic-ai/sdk', '@anthropic-ai/sdk/*'],
    message: 'The product runs on OpenAI with no Anthropic fallback. See docs/decisions/0006-openai-model-tiers.md.',
  },
  {
    // Relative hrefs through next/link drop the /en, /fr, /it prefix.
    group: ['next/link'],
    message: "Use { Link } from '@/i18n/navigation' so hrefs keep the active locale prefix.",
  },
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'react-hooks/set-state-in-effect': 'error',
      'react-hooks/purity': 'error',
      'react-hooks/refs': 'error',
    },
  },
  {
    // Type-aware rules for the bugs a type checker sees but tsc does not report:
    // a dropped promise loses its error, and a new union member slips past a switch.
    files: ['src/**/*.{ts,tsx}', 'convex/**/*.ts', 'tests/**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      // An async onClick is the normal React pattern; the handler owns its errors.
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { attributes: false } }],
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': ['error', { considerDefaultExhaustiveForUnions: true }],
    },
  },
  // Official Convex rules. Every public function is internet-reachable, so it must
  // call an access check (requireUser, requireAdmin, ...) at its top level.
  // The plugin targets every `**/convex/**` path; tests under tests/unit/convex are not functions.
  ...convexPlugin.configs.recommended.map((config) => ({ ...config, files: ['convex/**/*.ts'] })),
  {
    files: ['convex/**/*.ts'],
    rules: {
      // The plugin's default names (require*, assert*, check*, ensure*, can*, has*)
      // plus our helpers that do not follow them. getAuthUserId returns null when
      // signed out, so it only counts because every caller branches on that null;
      // getFeatureByIdForCurrentUser and validateAuthenticatedUser check ownership
      // and auth themselves (lib/featureHelpers.ts).
      '@convex-dev/require-access-control': [
        'error',
        {
          pattern:
            '^(require|assert|check|ensure|can)([A-Z_]|$)|^has[A-Z_]|^(getAuthUserId|getFeatureByIdForCurrentUser|validateAuthenticatedUser)$',
        },
      ],
      '@convex-dev/no-collect-in-query': 'error',
      '@convex-dev/no-filter-in-query': 'error',
      '@convex-dev/no-top-of-hour-crons': 'error',
      // `db.get('table', id)` everywhere is a codebase-wide rewrite with a Convex
      // deploy; adopt it in its own change, not through this lint.
      '@convex-dev/explicit-table-ids': 'off',
    },
  },
  {
    // Bun types `vi.mock` as a possible promise (its factory may be async). It is hoisted and
    // awaited before the file runs, so only that call is exempt.
    files: ['tests/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-floating-promises': [
        'error',
        { allowForKnownSafeCalls: [{ from: 'package', package: 'bun-types', name: ['mock', 'doMock'] }] },
      ],
    },
  },
  {
    files: ['src/**/*.{test,spec}.{ts,tsx}', 'tests/unit/**/*.{ts,tsx}', 'tests/integration/**/*.{ts,tsx}'],
    plugins: { vitest },
    rules: {
      ...vitest.configs.recommended.rules,
      // Shared helpers such as expectDenied() assert on the test's behalf.
      'vitest/expect-expect': ['error', { assertFunctionNames: ['expect', 'expect*', 'assert*', 'validateParams'] }],
      // expect(value, 'why') is Vitest's custom failure message.
      'vitest/valid-expect': ['error', { maxArgs: 2 }],
      'vitest/no-conditional-tests': 'error',
      'vitest/no-conditional-in-test': 'error',
      'vitest/no-test-return-statement': 'error',
    },
  },
  {
    ...playwright.configs['flat/recommended'],
    files: ['tests/e2e/**/*.ts'],
    // Warnings never block a push, so the recommended set runs as errors.
    rules: {
      ...Object.fromEntries(
        Object.entries(playwright.configs['flat/recommended'].rules).map(([rule, level]) => [
          rule,
          level === 'warn' ? 'error' : level,
        ]),
      ),
      'playwright/expect-expect': ['error', { assertFunctionPatterns: ['^expect', '^assert'] }],
      // A runtime skip with a reason (no credentials, wrong viewport) is allowed;
      // an unconditional `test.skip(...)` or `.skip` modifier still fails.
      'playwright/no-skipped-test': ['error', { allowConditional: true }],
    },
  },
  {
    // No going back to Anthropic by accident. The migration to OpenAI is
    // deliberate and has no fallback, so a stray import is a mistake rather than a
    // choice. `tests/unit/lib/ai/no-anthropic-sdk.test.ts` covers the forms a lint
    // rule cannot see, such as a dynamic import, and checks package.json.
    files: ['src/**/*.{ts,tsx}', 'convex/**/*.ts', 'scripts/**/*.ts', 'tests/**/*.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: SHARED_IMPORT_BANS }] },
  },
  {
    // `convex dev`/`deploy` bundle convex/ with convex/tsconfig.json: no `@/` path
    // alias exists there, so such an import passes the root tsc and breaks the deploy.
    files: ['convex/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...SHARED_IMPORT_BANS,
            {
              group: ['@/*'],
              message: "convex/ has no '@/' alias (convex/tsconfig.json): use a relative path such as '../src/lib/…'.",
            },
          ],
        },
      ],
    },
  },
  {
    // Next's router hooks see and write the locale prefix by hand; next-intl's
    // read locale-free paths and add the prefix themselves. A separate rule name
    // because it covers the app code only: tests and scripts may use Next's.
    files: ['src/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'next/navigation',
              importNames: ['useRouter', 'usePathname', 'redirect'],
              message:
                "Use useRouter, usePathname and redirect from '@/i18n/navigation': locale-free paths, prefix added for you.",
            },
          ],
        },
      ],
    },
  },
  prettierConfig,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    '.next/**',
    'out/**',
    'build/**',
    'next-env.d.ts',
    'convex/_generated/**',
    'coverage/**',
    // Vendored minified files
    'public/**/*.mjs',
    // Gitignored scratch space. Linting it only ever blocks a push over a file
    // that will never be committed.
    '.tmp/**',
    // Other branches checked out in worktrees/; each lints itself.
    'worktrees/**',
  ]),
]);

export default eslintConfig;

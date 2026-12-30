import path from 'node:path';

/**
 * Credentials of a pre-existing tester account on the development Convex
 * deployment. Never hardcode them: local runs read them from the shell, CI from
 * repository secrets. When they are absent every authenticated spec skips so
 * the guest suite stays green.
 */
export const E2E_USER_EMAIL = process.env.E2E_USER_EMAIL?.trim() ?? '';
export const E2E_USER_PASSWORD = process.env.E2E_USER_PASSWORD ?? '';
export const hasE2EUser = E2E_USER_EMAIL.length > 0 && E2E_USER_PASSWORD.length > 0;
export const E2E_USER_SKIP_REASON = 'E2E_USER_EMAIL / E2E_USER_PASSWORD not set; authenticated specs skipped';

/** storageState written by auth.setup.ts and consumed by the *-auth projects. */
export const AUTH_STATE_PATH = path.join(__dirname, '.auth', 'user.json');

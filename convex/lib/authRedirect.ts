import { isAppClosed } from '../../src/lib/app-closed/flag';
import { deploymentEnv } from './deploymentEnv';

/**
 * Convex Auth `callbacks.redirect`: where an OAuth sign-in (and the link in a
 * verification email) may send its one-time `code`.
 *
 * Web: the library's default rule, unchanged: a query (`?locale=en`), a path,
 * or a URL on SITE_URL. Native: exactly `toptech://auth`, the iOS app's
 * callback (docs/decisions/0012-native-ios-client-auth.md), and only while the
 * product is open: closed, there is no app to return to. Every other value
 * throws, so the code never reaches another scheme or host. The code alone is
 * useless: `auth:signIn` also needs the verifier the app kept from the start.
 */
export const NATIVE_AUTH_REDIRECT = 'toptech://auth';

function siteUrl(): string {
  const value = deploymentEnv.SITE_URL;
  if (!value) throw new Error('Missing environment variable `SITE_URL`');
  return value.replace(/\/$/, '');
}

export async function authRedirect({ redirectTo }: { redirectTo: string }): Promise<string> {
  if (redirectTo === NATIVE_AUTH_REDIRECT && !isAppClosed()) return redirectTo;
  const baseUrl = siteUrl();
  if (redirectTo.startsWith('?') || redirectTo.startsWith('/')) return `${baseUrl}${redirectTo}`;
  if (redirectTo.startsWith(baseUrl)) {
    const after = redirectTo[baseUrl.length];
    if (after === undefined || after === '?' || after === '/') return redirectTo;
  }
  throw new Error(`Invalid \`redirectTo\` ${redirectTo} for configured SITE_URL: ${baseUrl}`);
}

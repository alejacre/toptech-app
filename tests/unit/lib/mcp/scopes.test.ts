// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { B2B_SCOPE, OAUTH_SCOPE_MESSAGE_KEY, USER_SCOPE, isOAuthScope } from '@/lib/mcp/scopes';
import { LOCALES } from '@/i18n/locales';

describe('OAuth scope vocabulary', () => {
  it('only treats the grantable scopes as OAuth scopes', () => {
    expect([USER_SCOPE, B2B_SCOPE].every(isOAuthScope)).toBe(true);
    expect(['admin', 'support', 'toString', 'constructor', ''].some(isOAuthScope)).toBe(false);
  });

  it.each(LOCALES)('every grantable scope has consent copy in %s', (locale) => {
    const messages = JSON.parse(readFileSync(resolve(__dirname, `../../../../messages/${locale}.json`), 'utf8')) as {
      pages: { oauthConsent: Record<string, string> };
    };
    for (const key of Object.values(OAUTH_SCOPE_MESSAGE_KEY)) {
      expect(messages.pages.oauthConsent[key], key).toEqual(expect.any(String));
    }
  });
});

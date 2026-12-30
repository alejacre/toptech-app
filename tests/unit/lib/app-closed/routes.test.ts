// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { isOpenWhileClosed } from '@/lib/app-closed/routes';

describe('isOpenWhileClosed', () => {
  it.each([
    '/',
    '/en',
    '/fr/',
    '/unsubscribe',
    '/EN/privacy',
    '/auth/login',
    '/profile',
    '/en/profile/account',
    '/organizations/1',
    '/admin/newsletter',
    '/api/auth',
    '/api/account/export',
    '/api/billing/webhook',
    '/api/mcp',
  ])('keeps %s open', (path) => expect(isOpenWhileClosed(path)).toBe(true));

  it.each([
    '/pricing',
    '/diagnostico',
    '/it/diagnostico/completo',
    '/newsletter/confirm',
    '/api/career-diagnostic/funnel',
    '/api/newsletter/subscribe',
    '/en/pricing',
    '/auth/signup',
    '/cv-roast',
    '/fr/mock-interview/session/1',
    '/job-search',
    '/enterprise',
    '/profile/plan',
    '/oauth/authorize',
    '/newsletters',
    '/api/billing/checkout',
    '/api/roast-cv',
    '/api/assistant',
    '/api/feedback',
    '/api/oauth/register',
    '/api/a-route-added-later',
  ])('closes %s', (path) => expect(isOpenWhileClosed(path)).toBe(false));
});

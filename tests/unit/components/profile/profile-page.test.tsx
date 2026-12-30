import React from 'react';
import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  redirect: vi.fn((target: { href: string; locale: string }) => {
    throw new Error(`NEXT_REDIRECT ${target.href}`);
  }),
  replace: vi.fn(),
}));
vi.mock('@/i18n/navigation', () => ({ redirect: mocks.redirect, useRouter: () => ({ replace: mocks.replace }) }));
vi.mock('@/hooks/use-current-user', () => ({ useCurrentUser: () => ({ user: { email: 'ana@example.com' } }) }));
vi.mock('@/components/shared/profile-avatar', () => ({ ProfileAvatar: () => null }));
vi.mock('@/app/[locale]/(app)/profile/_components/profile-nav', () => ({ ProfileNav: () => <nav /> }));

import ProfilePage from '@/app/[locale]/(app)/profile/page';
import { ProfileHub } from '@/app/[locale]/(app)/profile/_components/profile-hub';

const call = (query: Record<string, string | string[]>) =>
  ProfilePage({ params: Promise.resolve({ locale: 'it' }), searchParams: Promise.resolve(query) });

describe('/profile', () => {
  beforeEach(() => {
    mocks.redirect.mockClear();
    mocks.replace.mockClear();
  });
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('sends a Stripe return from before the split to the plan, keeping its query', async () => {
    await expect(call({ billing: 'success', session_id: 'cs_123' })).rejects.toThrow('NEXT_REDIRECT');
    expect(mocks.redirect).toHaveBeenCalledWith({
      href: '/profile/plan?billing=success&session_id=cs_123',
      locale: 'it',
    });

    await expect(call({ billing: 'cancel' })).rejects.toThrow('NEXT_REDIRECT');
    expect(mocks.redirect).toHaveBeenLastCalledWith({ href: '/profile/plan?billing=cancel', locale: 'it' });
  });

  it('renders the list when there is no Stripe return', async () => {
    const page = await call({});
    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(page).toBeTruthy();
  });

  it.each([
    ['#logros', '/profile/progress'],
    ['#onboarding-profile', '/profile/professional'],
  ])('opens the subpage that replaced the old %s anchor', (hash, target) => {
    window.history.replaceState(null, '', `/profile${hash}`);
    render(<ProfileHub />);
    expect(mocks.replace).toHaveBeenCalledWith(target);
  });

  it('stays on the list without an old anchor', () => {
    render(<ProfileHub />);
    expect(mocks.replace).not.toHaveBeenCalled();
  });
});

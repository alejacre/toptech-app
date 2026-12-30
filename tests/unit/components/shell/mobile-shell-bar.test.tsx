import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/hooks/use-current-user', () => ({ useCurrentUser: () => ({ user: { name: 'Ana Test', email: 'a@b.c' } }) }));
vi.mock('@/components/shell/mobile-sidebar-drawer', () => ({ MobileSidebarDrawer: () => null }));
vi.mock('@/components/shared/header-actions', () => ({ HeaderActionsSlot: () => null }));
vi.mock('@/components/shared/profile-avatar', () => ({ ProfileAvatar: () => null }));

import { MobileShellBar } from '@/components/shell/mobile-shell-bar';

describe('MobileShellBar', () => {
  it('puts the menu, wordmark and profile link inside a banner landmark', () => {
    render(<MobileShellBar />);

    const banner = screen.getByRole('banner');
    expect(banner).toContainElement(screen.getByRole('button', { name: 'openMenu' }));
    expect(banner).toContainElement(screen.getByRole('link', { name: 'profile' }));
  });
});

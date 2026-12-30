import React from 'react';
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { render } from '../../../utils/render';

// The layout's Convex Auth provider reads the session cookie; this test is about what it wraps.
vi.mock('@/components/session/server-session-providers', () => ({
  ServerSessionProviders: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));
vi.mock('@/components/i18n/area-messages', () => ({
  AreaMessages: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));
vi.mock('@/components/b2b/b2b-provider', () => ({
  B2BWorkspaceProvider: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));

vi.mock('@/components/b2b/b2b-shell', () => ({
  B2BShell: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));

import B2BLayout from '@/app/[locale]/(b2b)/layout';

describe('B2BLayout', () => {
  it('masks member data from analytics autocapture and session replay', () => {
    render(
      <B2BLayout>
        <span>student@example.com</span>
      </B2BLayout>,
    );

    const privacyBoundary = screen.getByText('student@example.com').parentElement;
    expect(privacyBoundary).toHaveClass('ph-no-capture', 'ph-mask');
    expect(privacyBoundary).toHaveAttribute('data-clarity-mask', 'true');
  });
});

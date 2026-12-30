import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getFunctionName } from 'convex/server';
import { describe, expect, it, vi } from 'vitest';
import { mockUseMutation, mockUseQuery } from '../../../mocks/convex';
import { render } from '../../../utils/render';

// The locale-aware router keeps /en, /fr… in the URL; next/navigation's would drop it.
const localePush = vi.hoisted(() => vi.fn());
const plainPush = vi.hoisted(() => vi.fn());
vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) =>
    React.createElement('a', { href, ...props }, children),
  useRouter: () => ({ push: localePush }),
  usePathname: () => '/admin/newsletter',
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: plainPush }),
  useSearchParams: () => new URLSearchParams(),
}));

import AdminNewsletterPage from '@/app/[locale]/admin/(protected)/newsletter/page';

const duplicateAsDraft = vi.fn();

describe('AdminNewsletterPage duplicate', () => {
  it('opens the new draft through the locale-aware router', async () => {
    const user = userEvent.setup();
    duplicateAsDraft.mockResolvedValue({ id: 'ed_2' });
    mockUseMutation.mockImplementation(((ref: unknown) =>
      getFunctionName(ref as never) === 'newsletterEditions:duplicateAsDraft' ? duplicateAsDraft : vi.fn()) as never);
    mockUseQuery.mockImplementation(((ref: unknown) =>
      getFunctionName(ref as never) === 'newsletterEditions:list'
        ? [{ _id: 'ed_1', _creationTime: 1, status: 'sent', editionNumber: 4, title: 'Edición', sentAt: 1 }]
        : undefined) as never);
    render(<AdminNewsletterPage />);

    await user.click(await screen.findByRole('button', { name: 'actions.more' }));
    await user.click(await screen.findByRole('menuitem', { name: 'actions.duplicate' }));

    await waitFor(() => expect(localePush).toHaveBeenCalledWith('/admin/newsletter/editor/ed_2'));
    expect(plainPush).not.toHaveBeenCalled();
  });
});

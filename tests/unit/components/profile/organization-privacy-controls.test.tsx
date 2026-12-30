import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Id } from '../../../../convex/_generated/dataModel';
import {
  collectPrivacyExportPages,
  OrganizationPrivacyControlsView,
  type OrganizationPrivacyRow,
} from '../../../../src/app/[locale]/(app)/profile/_components/organization-privacy-controls';

const organizationId = 'organization_test' as Id<'organizations'>;
type ViewProps = Parameters<typeof OrganizationPrivacyControlsView>[0];
type ViewCallbacks = Pick<ViewProps, 'onGrant' | 'onRevoke' | 'onRevokeAll' | 'onExport'>;

function row(overrides: Partial<OrganizationPrivacyRow> = {}): OrganizationPrivacyRow {
  return {
    organization: {
      id: organizationId,
      name: 'Test Academy',
      slug: 'test-academy',
      status: 'active',
    },
    consent: null,
    currentPolicyVersion: '2026-08-19',
    requiresReconsent: false,
    hasRevocableConsent: false,
    canGrant: true,
    ...overrides,
  };
}

function renderView(rows: OrganizationPrivacyRow[], overrides: Partial<ViewCallbacks> = {}, grantsEnabled = true) {
  const callbacks: ViewCallbacks = {
    onGrant: vi.fn().mockResolvedValue(undefined),
    onRevoke: vi.fn().mockResolvedValue(undefined),
    onRevokeAll: vi.fn().mockResolvedValue(undefined),
    onExport: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
  render(
    <OrganizationPrivacyControlsView rows={rows} grantsEnabled={grantsEnabled} exportState="idle" {...callbacks} />,
  );
  return callbacks;
}

describe('OrganizationPrivacyControlsView', () => {
  it('starts every scope unchecked when the user has not consented', () => {
    renderView([row()]);

    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes).toHaveLength(4);
    for (const checkbox of checkboxes) expect(checkbox).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'actions.grant' })).toBeDisabled();
  });

  it('grants only the scopes explicitly selected by the user', async () => {
    const { onGrant } = renderView([row()]);
    fireEvent.click(screen.getByRole('checkbox', { name: /scopes\.journey_progress\.title/ }));
    fireEvent.click(screen.getByRole('button', { name: 'actions.grant' }));

    await waitFor(() => expect(onGrant).toHaveBeenCalledWith(organizationId, ['journey_progress']));
  });

  it('offers immediate revocation for an active consent', async () => {
    const { onRevoke } = renderView([
      row({
        hasRevocableConsent: true,
        consent: {
          status: 'granted',
          scopes: ['journey_progress'],
          policyVersion: '2026-08-19',
          grantedAt: 100,
          revokedAt: undefined,
          updatedAt: 100,
        },
      }),
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'actions.revoke' }));

    await waitFor(() => expect(onRevoke).toHaveBeenCalledWith(organizationId));
  });

  it('keeps history, revocation, and export available when new grants are disabled', async () => {
    const { onGrant, onRevoke, onExport } = renderView(
      [
        row({
          hasRevocableConsent: true,
          consent: {
            status: 'granted',
            scopes: ['journey_progress'],
            policyVersion: '2026-08-19',
            grantedAt: 100,
            revokedAt: undefined,
            updatedAt: 100,
          },
        }),
      ],
      {},
      false,
    );

    expect(screen.getByText('Test Academy')).toBeInTheDocument();
    expect(screen.getByText('grantingDisabled')).toBeInTheDocument();
    expect(screen.getAllByRole('checkbox').every((checkbox) => checkbox.hasAttribute('disabled'))).toBe(true);
    expect(screen.getByRole('button', { name: 'actions.save' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'actions.revoke' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'actions.revokeAll' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'actions.export' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'actions.revoke' }));
    await waitFor(() => expect(onRevoke).toHaveBeenCalledWith(organizationId));
    expect(onGrant).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'actions.export' }));
    await waitFor(() => expect(onExport).toHaveBeenCalledOnce());
  });

  it('shows revocation progress on the revocation button', async () => {
    let finishRevoke: (() => void) | undefined;
    const onRevoke = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishRevoke = resolve;
        }),
    );
    renderView(
      [
        row({
          hasRevocableConsent: true,
          consent: {
            status: 'granted',
            scopes: ['journey_progress'],
            policyVersion: '2026-08-19',
            grantedAt: 100,
            revokedAt: undefined,
            updatedAt: 100,
          },
        }),
      ],
      { onRevoke },
    );

    const revokeButton = screen.getByRole('button', { name: 'actions.revoke' });
    fireEvent.click(revokeButton);

    expect(revokeButton).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: 'actions.save' })).toHaveAttribute('aria-busy', 'false');

    finishRevoke?.();
    await waitFor(() => expect(revokeButton).toHaveAttribute('aria-busy', 'false'));
  });

  it('allows revoking a prior-version grant without re-consenting first', async () => {
    const { onRevoke } = renderView([
      row({
        canGrant: false,
        requiresReconsent: true,
        hasRevocableConsent: true,
      }),
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'actions.revoke' }));

    await waitFor(() => expect(onRevoke).toHaveBeenCalledWith(organizationId));
  });

  it('requires confirmation before revoking all organizations', async () => {
    const { onRevokeAll } = renderView([
      row({
        hasRevocableConsent: true,
        consent: {
          status: 'granted',
          scopes: ['journey_progress'],
          policyVersion: '2026-08-19',
          grantedAt: 100,
          revokedAt: undefined,
          updatedAt: 100,
        },
      }),
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'actions.revokeAll' }));
    expect(onRevokeAll).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'revokeAllDialog.confirm' }));

    await waitFor(() => expect(onRevokeAll).toHaveBeenCalledOnce());
    expect(await screen.findByRole('status')).toHaveTextContent('success.revokedAll');
  });

  it('prevents overlapping privacy actions', async () => {
    let finishGrant: (() => void) | undefined;
    const onGrant = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishGrant = resolve;
        }),
    );
    renderView(
      [
        row({
          hasRevocableConsent: true,
        }),
      ],
      { onGrant },
    );

    fireEvent.click(screen.getByRole('checkbox', { name: /scopes\.journey_progress\.title/ }));
    fireEvent.click(screen.getByRole('button', { name: 'actions.grant' }));

    expect(screen.getByRole('button', { name: 'actions.export' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'actions.revokeAll' })).toBeDisabled();
    expect(screen.getAllByRole('checkbox').every((checkbox) => checkbox.hasAttribute('disabled'))).toBe(true);

    finishGrant?.();
    await waitFor(() => expect(screen.getByRole('button', { name: 'actions.export' })).toBeEnabled());
  });
});

describe('collectPrivacyExportPages', () => {
  it('collects every page with one cursor chain', async () => {
    const loadPage = vi
      .fn()
      .mockResolvedValueOnce({ page: ['first'], isDone: false, continueCursor: 'next' })
      .mockResolvedValueOnce({ page: ['second'], isDone: true, continueCursor: '' });

    await expect(collectPrivacyExportPages(loadPage)).resolves.toEqual(['first', 'second']);
    expect(loadPage).toHaveBeenNthCalledWith(1, null);
    expect(loadPage).toHaveBeenNthCalledWith(2, 'next');
  });
});

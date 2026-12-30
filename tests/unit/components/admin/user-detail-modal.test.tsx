import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { mockUseQuery } from '../../../mocks/convex';
import { render } from '../../../utils/render';
import { UserDetailModal } from '@/components/admin/details/users/user-detail-modal';
import type { UserWithCredits } from '@/components/admin/details/users/types';

const free = { used: 0, limit: null };
const USER = {
  id: 'u1',
  email: 'ana@example.com',
  createdAt: Date.UTC(2026, 0, 1),
  newsletterStatus: 'active',
  isBlocked: false,
  isWhitelisted: false,
  credits: { cvRoast: free, salary: free, linkedin: free, mockInterview: free, coverLetter: free, resumeBuilder: free },
} as unknown as UserWithCredits;

function renderModal(
  onClose = vi.fn(),
  errorMessage: string | null = null,
  {
    user = USER,
    onSaveLimits = vi.fn(async () => true),
  }: { user?: UserWithCredits; onSaveLimits?: (limits: unknown) => Promise<boolean> } = {},
) {
  mockUseQuery.mockReturnValue(undefined);
  render(modal({ user, onClose, onSaveLimits, errorMessage }));
  return onClose;
}

function modal({
  user,
  onClose = vi.fn(),
  onSaveLimits = vi.fn(async () => true),
  errorMessage = null,
  isSavingLimits = false,
}: {
  user: UserWithCredits;
  onClose?: () => void;
  onSaveLimits?: (limits: unknown) => Promise<boolean>;
  errorMessage?: string | null;
  isSavingLimits?: boolean;
}) {
  return (
    <UserDetailModal
      user={user}
      onClose={onClose}
      onToggleAdmin={vi.fn()}
      onToggleTester={vi.fn()}
      onToggleBlock={vi.fn()}
      onToggleNewsletter={vi.fn()}
      onSaveLimits={onSaveLimits}
      isTogglingAdmin={false}
      isTogglingTester={false}
      isTogglingBlock={false}
      isTogglingNewsletter={false}
      isSavingLimits={isSavingLimits}
      errorMessage={errorMessage}
    />
  );
}

describe('UserDetailModal voice minutes', () => {
  it('marks mock interview minutes as a minimum while the voice counter is not seeded', () => {
    renderModal(vi.fn(), null, { user: { ...USER, mockInterviewUsedIsLowerBound: true } });

    // The test intl mock returns keys: the tile reads "at least" and the note explains why.
    expect(screen.getByText('detail.atLeast/∞')).toBeInTheDocument();
    expect(screen.getByText('detail.voiceLowerBound')).toBeInTheDocument();
  });

  it('shows the exact minutes once the counter holds every call', () => {
    renderModal(vi.fn(), null, { user: { ...USER, mockInterviewUsedIsLowerBound: false } });

    expect(screen.queryByText('detail.atLeast/∞')).not.toBeInTheDocument();
    expect(screen.queryByText('detail.voiceLowerBound')).not.toBeInTheDocument();
  });
});

describe('UserDetailModal', () => {
  it('is a modal dialog named by the user, with focus kept inside', async () => {
    const user = userEvent.setup();
    renderModal();

    const dialog = screen.getByRole('dialog', { name: 'ana@example.com' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement));

    for (let i = 0; i < 8; i++) await user.tab();
    expect(dialog).toContainElement(document.activeElement as HTMLElement);
  });

  it('closes with Escape and with the close button', async () => {
    const user = userEvent.setup();
    const onClose = renderModal();

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'detail.close' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('shows the last action error inside the dialog', () => {
    renderModal(vi.fn(), 'Could not save');
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save');
  });

  describe('limits editor', () => {
    // Pro limits shown for every feature; only salary carries an admin override.
    const PRO = {
      ...USER,
      credits: {
        cvRoast: { used: 1, limit: 8 },
        salary: { used: 0, limit: 7 },
        linkedin: { used: 0, limit: 8 },
        mockInterview: { used: 0, limit: 60 },
        coverLetter: { used: 0, limit: 8 },
        resumeBuilder: { used: 0, limit: 100 },
        jobFit: { used: 0, limit: 20 },
        selfMapping: { used: 0, limit: 3 },
      },
      limitOverrides: { salary: 7 },
    } as unknown as UserWithCredits;

    async function openEditor(saved = true) {
      const onSaveLimits = vi.fn(async () => saved);
      const user = userEvent.setup();
      renderModal(vi.fn(), null, { user: PRO, onSaveLimits });
      await user.click(screen.getByRole('button', { name: 'detail.edit' }));
      // FEATURE_KEYS order: cvRoast, salary, linkedin, mockInterview, coverLetter, resumeBuilder.
      return { user, onSaveLimits, inputs: screen.getAllByRole('textbox') };
    }

    it('fills in only the overrides, with the plan limit as the placeholder of the rest', async () => {
      const { inputs } = await openEditor();
      expect(inputs[0]).toHaveValue('');
      expect(inputs[0]).toHaveAttribute('placeholder', '8');
      expect(inputs[1]).toHaveValue('7');
    });

    it('saves only the feature the admin changed, so the others keep following the plan', async () => {
      const { user, onSaveLimits, inputs } = await openEditor();
      await user.type(inputs[2], '4');
      await user.click(screen.getByRole('button', { name: 'detail.saveLimits' }));
      expect(onSaveLimits).toHaveBeenCalledWith({ linkedin: 4 });
    });

    it('keeps an override another admin set while this one edits, and saves only what this admin edited', async () => {
      const onSaveLimits = vi.fn(async () => true);
      const user = userEvent.setup();
      mockUseQuery.mockReturnValue(undefined);
      const { rerender } = render(modal({ user: PRO, onSaveLimits }));
      await user.click(screen.getByRole('button', { name: 'detail.edit' }));

      // A live update: another admin overrides CV Roast meanwhile.
      rerender(modal({ user: { ...PRO, limitOverrides: { salary: 7, cvRoast: 3 } }, onSaveLimits }));
      const inputs = screen.getAllByRole('textbox');
      expect(inputs[0]).toHaveValue('3');
      await user.type(inputs[2], '4');
      await user.click(screen.getByRole('button', { name: 'detail.saveLimits' }));

      expect(onSaveLimits).toHaveBeenCalledWith({ linkedin: 4 });
    });

    it("never undoes another admin's change to a field this admin typed in and put back", async () => {
      const onSaveLimits = vi.fn(async () => true);
      const user = userEvent.setup();
      mockUseQuery.mockReturnValue(undefined);
      const { rerender } = render(modal({ user: PRO, onSaveLimits }));
      await user.click(screen.getByRole('button', { name: 'detail.edit' }));
      let inputs = screen.getAllByRole('textbox');
      // CV Roast had no override: typed and emptied again. Salary was 7: emptied and typed 07 again.
      await user.type(inputs[0], '4');
      await user.clear(inputs[0]);
      await user.clear(inputs[1]);
      await user.type(inputs[1], '07');

      // Meanwhile another admin sets CV Roast to 3 and Salary to 9.
      rerender(modal({ user: { ...PRO, limitOverrides: { salary: 9, cvRoast: 3 } }, onSaveLimits }));
      inputs = screen.getAllByRole('textbox');
      await user.type(inputs[2], '4');
      await user.click(screen.getByRole('button', { name: 'detail.saveLimits' }));

      expect(onSaveLimits).toHaveBeenCalledWith({ linkedin: 4 });
    });

    it('blocks the save while an input without an override holds anything but digits', async () => {
      const { user, onSaveLimits, inputs } = await openEditor();
      await user.type(inputs[2], '4');
      await user.type(inputs[0], 'e5');
      expect(inputs[0]).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByRole('button', { name: 'detail.saveLimits' })).toBeDisabled();
      // Deleting the bad text again clears the mark: the input is back to following the plan.
      await user.clear(inputs[0]);
      expect(inputs[0]).not.toHaveAttribute('aria-invalid');
      await user.click(screen.getByRole('button', { name: 'detail.saveLimits' }));
      expect(onSaveLimits).toHaveBeenCalledWith({ linkedin: 4 });
    });

    it('clears an override the admin empties', async () => {
      const { user, onSaveLimits, inputs } = await openEditor();
      await user.clear(inputs[1]);
      await user.click(screen.getByRole('button', { name: 'detail.saveLimits' }));
      expect(onSaveLimits).toHaveBeenCalledWith({ salary: null });
    });

    it('blocks the save while a value is not a whole number of 0 or more, and marks it', async () => {
      const { user, onSaveLimits, inputs } = await openEditor();
      await user.type(inputs[3], '9');
      await user.type(inputs[0], '-2');
      const save = screen.getByRole('button', { name: 'detail.saveLimits' });
      expect(save).toBeDisabled();
      expect(inputs[0]).toHaveAttribute('aria-invalid', 'true');
      await user.clear(inputs[0]);
      await user.type(inputs[2], '1.5');
      expect(save).toBeDisabled();
      await user.clear(inputs[2]);
      expect(save).toBeEnabled();
      await user.click(save);
      expect(onSaveLimits).toHaveBeenCalledWith({ mockInterview: 9 });
    });

    it('closes after a save, so a later edit starts from the live values and never resends the saved one', async () => {
      const onSaveLimits = vi.fn(async () => true);
      const user = userEvent.setup();
      mockUseQuery.mockReturnValue(undefined);
      const { rerender } = render(modal({ user: PRO, onSaveLimits }));
      await user.click(screen.getByRole('button', { name: 'detail.edit' }));
      await user.clear(screen.getAllByRole('textbox')[1]);
      await user.type(screen.getAllByRole('textbox')[1], '5');
      await user.click(screen.getByRole('button', { name: 'detail.saveLimits' }));
      expect(onSaveLimits).toHaveBeenLastCalledWith({ salary: 5 });
      expect(screen.queryAllByRole('textbox')).toHaveLength(0);

      // Another admin sets Salary to 9; this admin edits LinkedIn only.
      rerender(modal({ user: { ...PRO, limitOverrides: { salary: 9 } }, onSaveLimits }));
      await user.click(screen.getByRole('button', { name: 'detail.edit' }));
      expect(screen.getAllByRole('textbox')[1]).toHaveValue('9');
      await user.type(screen.getAllByRole('textbox')[2], '4');
      await user.click(screen.getByRole('button', { name: 'detail.saveLimits' }));
      expect(onSaveLimits).toHaveBeenLastCalledWith({ linkedin: 4 });
    });

    it('keeps the edits open when the save fails', async () => {
      const { user, onSaveLimits, inputs } = await openEditor(false);
      await user.type(inputs[2], '4');
      await user.click(screen.getByRole('button', { name: 'detail.saveLimits' }));
      expect(onSaveLimits).toHaveBeenCalledWith({ linkedin: 4 });
      expect(screen.getAllByRole('textbox')[2]).toHaveValue('4');
    });

    it('sends one save on a double click and locks the inputs while it runs', async () => {
      let finish: (saved: boolean) => void = () => undefined;
      const onSaveLimits = vi.fn(() => new Promise<boolean>((resolve) => (finish = resolve)));
      const user = userEvent.setup();
      mockUseQuery.mockReturnValue(undefined);
      const { rerender } = render(modal({ user: PRO, onSaveLimits }));
      await user.click(screen.getByRole('button', { name: 'detail.edit' }));
      await user.type(screen.getAllByRole('textbox')[2], '4');
      const save = screen.getByRole('button', { name: 'detail.saveLimits' });
      fireEvent.click(save);
      fireEvent.click(save);
      expect(onSaveLimits).toHaveBeenCalledTimes(1);

      // The parent marks the save in flight: nothing can be typed or toggled until it ends.
      rerender(modal({ user: PRO, onSaveLimits, isSavingLimits: true }));
      expect(screen.getAllByRole('textbox')[0]).toBeDisabled();
      expect(screen.getByRole('button', { name: 'detail.cancelEdit' })).toBeDisabled();
      await act(async () => finish(true));
    });

    it('starts again from the live values after Cancel', async () => {
      const { user, inputs } = await openEditor();
      await user.clear(inputs[1]);
      await user.type(inputs[1], '5');
      await user.click(screen.getByRole('button', { name: 'detail.cancelEdit' }));
      await user.click(screen.getByRole('button', { name: 'detail.edit' }));
      expect(screen.getAllByRole('textbox')[1]).toHaveValue('7');
      expect(screen.getByRole('button', { name: 'detail.saveLimits' })).toBeDisabled();
    });

    it('saves nothing when nothing was edited', async () => {
      const { onSaveLimits } = await openEditor();
      expect(screen.getByRole('button', { name: 'detail.saveLimits' })).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'detail.saveLimits' }));
      expect(onSaveLimits).not.toHaveBeenCalled();
    });
  });
});

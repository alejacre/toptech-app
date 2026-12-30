import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ToolSubmitButton, getSubmitBlocker } from '@/components/tools/wizard-controls';

describe('getSubmitBlocker', () => {
  it('names the first thing that keeps a tool from starting', () => {
    expect(getSubmitBlocker({ isFormValid: false, privacyConsent: false })).toBe('form');
    expect(getSubmitBlocker({ isFormValid: true, privacyConsent: false })).toBe('consent');
    expect(getSubmitBlocker({ isFormValid: true, privacyConsent: true })).toBeNull();
  });
});

describe('ToolSubmitButton', () => {
  it('stays reachable by Tab while blocked, says why, and does not submit', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <ToolSubmitButton disabled blockedBy="consent" onClick={onClick}>
        Analizar
      </ToolSubmitButton>,
    );

    const button = screen.getByRole('button', { name: 'Analizar' });
    expect(button).not.toBeDisabled();
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAccessibleDescription('submitHint.consent');

    await user.tab();
    expect(button).toHaveFocus();
    await user.keyboard('{Enter}');
    await user.keyboard(' ');
    await user.click(button);
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('submits once nothing blocks it', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <ToolSubmitButton blockedBy={null} onClick={onClick}>
        Analizar
      </ToolSubmitButton>,
    );
    const button = screen.getByRole('button', { name: 'Analizar' });
    expect(button).not.toHaveAttribute('aria-disabled');
    expect(screen.queryByText(/submitHint/)).not.toBeInTheDocument();
    await user.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('is a plain disabled button while busy, with no reason to show', () => {
    // Loading also disables the button, but there is nothing for the user to fix.
    render(
      <ToolSubmitButton disabled blockedBy={null}>
        Analizar
      </ToolSubmitButton>,
    );
    const button = screen.getByRole('button', { name: 'Analizar' });
    expect(button).toBeDisabled();
    expect(button).not.toHaveAttribute('aria-describedby');
    expect(screen.queryByText(/submitHint/)).not.toBeInTheDocument();
  });

  it('styles the button with className and places the block with wrapperClassName', () => {
    const { container } = render(
      <ToolSubmitButton className="justify-start" wrapperClassName="hidden sm:flex">
        Analizar
      </ToolSubmitButton>,
    );
    expect(screen.getByRole('button', { name: 'Analizar' })).toHaveClass('justify-start');
    expect(container.firstElementChild).toHaveClass('hidden', 'sm:flex');
    expect(container.firstElementChild).not.toHaveClass('justify-start');
  });
});

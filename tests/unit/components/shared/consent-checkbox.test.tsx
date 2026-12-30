import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ConsentCheckbox } from '@/components/shared/consent-checkbox';

describe('ConsentCheckbox', () => {
  const defaultProps = {
    id: 'consent-test',
    checked: false,
    onChange: vi.fn(),
    children: <span>I accept the terms</span>,
  };

  it('should render label text', () => {
    render(<ConsentCheckbox {...defaultProps} />);
    expect(screen.getByText('I accept the terms')).toBeInTheDocument();
  });

  it('should render unchecked by default', () => {
    render(<ConsentCheckbox {...defaultProps} />);
    const checkbox = screen.getByRole('checkbox');
    expect(checkbox).not.toBeChecked();
  });

  it('should render checked when checked prop is true', () => {
    render(<ConsentCheckbox {...defaultProps} checked={true} />);
    const checkbox = screen.getByRole('checkbox');
    expect(checkbox).toBeChecked();
  });

  it('should call onChange with true when clicking unchecked', () => {
    render(<ConsentCheckbox {...defaultProps} />);
    const checkbox = screen.getByRole('checkbox');
    fireEvent.click(checkbox);
    expect(defaultProps.onChange).toHaveBeenCalledWith(true);
  });

  it('should call onChange with false when clicking checked', () => {
    render(<ConsentCheckbox {...defaultProps} checked={true} />);
    const checkbox = screen.getByRole('checkbox');
    fireEvent.click(checkbox);
    expect(defaultProps.onChange).toHaveBeenCalledWith(false);
  });

  it('derives its accessible name from the visible label (WCAG 2.5.3 Label in Name)', () => {
    // Must NOT carry a hardcoded aria-label that would override the (translated)
    // visible consent text — the htmlFor/id-linked label is the accessible name.
    render(<ConsentCheckbox {...defaultProps} />);
    const checkbox = screen.getByRole('checkbox');
    expect(checkbox).not.toHaveAttribute('aria-label');
    expect(checkbox).toHaveAccessibleName('I accept the terms');
  });

  it('should apply custom className', () => {
    const { container } = render(<ConsentCheckbox {...defaultProps} className="mt-4" />);
    expect(container.firstChild).toHaveClass('mt-4');
  });

  it('should show checkmark SVG when checked', () => {
    const { container } = render(<ConsentCheckbox {...defaultProps} checked={true} />);
    expect(container.querySelector('svg')).toBeInTheDocument();
  });

  it('should not show checkmark SVG when unchecked', () => {
    const { container } = render(<ConsentCheckbox {...defaultProps} checked={false} />);
    expect(container.querySelector('svg')).not.toBeInTheDocument();
  });
});

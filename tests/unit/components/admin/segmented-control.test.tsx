import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { SegmentedControl } from '@/components/admin/segmented-control';

const OPTIONS = [
  { value: 7, label: '7 días' },
  { value: 30, label: '30 días' },
  { value: 90, label: '90 días' },
];

function Controlled({ onChange }: { onChange?: (value: number) => void }) {
  const [value, setValue] = useState(30);
  return (
    <SegmentedControl
      aria-label="Periodo"
      value={value}
      options={OPTIONS}
      onChange={(next) => {
        setValue(next);
        onChange?.(next);
      }}
    />
  );
}

describe('SegmentedControl', () => {
  it('is a named radio group with the selected option checked', () => {
    render(<Controlled />);
    const group = screen.getByRole('radiogroup', { name: 'Periodo' });
    expect(group).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: '30 días' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: '7 días' })).toHaveAttribute('aria-checked', 'false');
  });

  it('selects an option with one click and reports its value', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);

    await user.click(screen.getByRole('radio', { name: '7 días' }));
    expect(onChange).toHaveBeenCalledWith(7);
    expect(screen.getByRole('radio', { name: '7 días' })).toHaveAttribute('aria-checked', 'true');
  });

  it('does not report a click on the option already selected', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);
    await user.click(screen.getByRole('radio', { name: '30 días' }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('is one tab stop and moves the selection with the arrow keys, wrapping at the ends', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);

    // Only the checked radio is in the tab order.
    expect(screen.getByRole('radio', { name: '30 días' })).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('radio', { name: '7 días' })).toHaveAttribute('tabindex', '-1');

    await user.tab();
    expect(screen.getByRole('radio', { name: '30 días' })).toHaveFocus();

    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: '90 días' })).toHaveFocus();
    expect(onChange).toHaveBeenLastCalledWith(90);

    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: '7 días' })).toHaveFocus();
    expect(onChange).toHaveBeenLastCalledWith(7);

    await user.keyboard('{ArrowLeft}');
    expect(onChange).toHaveBeenLastCalledWith(90);

    await user.keyboard('{Home}');
    expect(onChange).toHaveBeenLastCalledWith(7);
    await user.keyboard('{End}');
    expect(onChange).toHaveBeenLastCalledWith(90);
  });

  it('keeps string values as they are', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <SegmentedControl
        aria-label="Fuente"
        variant="chips"
        value="linkedin"
        onChange={onChange}
        options={[
          { value: 'linkedin', label: 'LinkedIn' },
          { value: 'whatsapp', label: 'WhatsApp' },
        ]}
      />,
    );
    await user.click(screen.getByRole('radio', { name: 'WhatsApp' }));
    expect(onChange).toHaveBeenCalledWith('whatsapp');
  });
});

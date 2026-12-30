import { createRef } from 'react';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { render } from '../../../utils/render';
import { StatusSelect } from '@/components/admin/status-pill';

function renderSelect(props: Partial<React.ComponentProps<typeof StatusSelect>> = {}) {
  render(
    <StatusSelect value="new" aria-label="Lead status" onChange={() => {}} {...props}>
      <option value="new">New</option>
      <option value="won">Won</option>
    </StatusSelect>,
  );
  return { select: screen.getByRole('combobox', { name: 'Lead status' }) };
}

describe('StatusSelect', () => {
  it('is a native select with its options, value and accessible name', () => {
    const { select } = renderSelect();

    expect(select.tagName).toBe('SELECT');
    expect(select).toHaveValue('new');
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['New', 'Won']);
  });

  it('passes the change through', async () => {
    const user = userEvent.setup();
    const picked: string[] = [];
    const { select } = renderSelect({ onChange: (event) => picked.push(event.target.value) });

    await user.selectOptions(select, 'won');

    expect(picked).toEqual(['won']);
  });

  it('forwards its ref to the select, like NativeSelect', () => {
    const ref = createRef<HTMLSelectElement>();
    const { select } = renderSelect({ ref });

    expect(ref.current).toBe(select);
  });

  // iOS Safari zooms into a field whose text is under 16px, and a phone needs a 44px target.
  it('grows to a 44px target below md, with 16px text on the select so iOS does not zoom', () => {
    const { select } = renderSelect();
    const pill = select.parentElement as HTMLElement;

    // The visible label stays list-sized so the pill does not crowd the row on phones.
    expect(pill).toHaveClass('max-md:min-h-11', 'max-md:text-sm');
    // The native select is what gets focus, so its own text must be 16px on phones too.
    expect(select).toHaveClass('max-md:text-base');
  });

  it('shows the selected label next to the chevron, not the widest option', () => {
    const { select } = renderSelect();
    const pill = select.parentElement as HTMLElement;
    const shown = pill.querySelector('span[aria-hidden="true"]');

    expect(shown?.textContent).toBe((select as HTMLSelectElement).selectedOptions[0]?.textContent);
  });

  it('cannot be changed while disabled', async () => {
    const user = userEvent.setup();
    const picked: string[] = [];
    const { select } = renderSelect({ disabled: true, onChange: (event) => picked.push(event.target.value) });

    await user.selectOptions(select, 'won').catch(() => {});

    expect(select).toBeDisabled();
    expect(picked).toEqual([]);
  });
});

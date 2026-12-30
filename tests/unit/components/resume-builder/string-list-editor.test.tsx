import { describe, expect, it } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { StringListEditor } from '@/app/[locale]/(app)/resume-builder/_components/editor/fields';

function Harness({ initial }: { initial: string[] }) {
  const [items, setItems] = useState(initial);
  return (
    <StringListEditor
      items={items}
      onChangeItem={(i, v) => setItems((prev) => prev.map((x, idx) => (idx === i ? v : x)))}
      onAdd={() => setItems((prev) => [...prev, ''])}
      onMove={(from, to) =>
        setItems((prev) => {
          const next = [...prev];
          const [moved] = next.splice(from, 1);
          next.splice(to, 0, moved);
          return next;
        })
      }
      onRemove={(i) => setItems((prev) => prev.filter((_, idx) => idx !== i))}
      itemLabel="Skill"
      placeholder=""
      maxLength={50}
      maxItems={10}
      addLabel="Add"
    />
  );
}

describe('StringListEditor keys', () => {
  it('keeps the same DOM node bound to an item when it is moved', () => {
    render(<Harness initial={['React', 'Convex', 'Next.js']} />);
    const convexInput = screen.getByDisplayValue('Convex');
    convexInput.focus();

    // Move "Convex" (index 1) up to index 0.
    fireEvent.click(screen.getAllByRole('button', { name: /moveUp/ })[1]);

    const inputs = screen.getAllByRole('textbox');
    expect(inputs[0]).toHaveValue('Convex');
    // Same element, not a re-bound sibling: focus and caret survive the move.
    expect(inputs[0]).toBe(convexInput);
    expect(document.activeElement).toBe(convexInput);
  });

  it('does not re-bind the following item when one is removed', () => {
    render(<Harness initial={['React', 'Convex', 'Next.js']} />);
    const nextInput = screen.getByDisplayValue('Next.js');
    fireEvent.click(screen.getAllByRole('button', { name: /remove/ })[1]);
    expect(screen.getAllByRole('textbox')).toHaveLength(2);
    expect(screen.getByDisplayValue('Next.js')).toBe(nextInput);
  });
});

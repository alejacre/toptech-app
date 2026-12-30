import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TextField } from '@/app/[locale]/(app)/resume-builder/_components/editor/fields';
import { ExperienceEditor } from '@/app/[locale]/(app)/resume-builder/_components/editor/experience-editor';

describe('Mi CV editor field names', () => {
  it('names a field by its label', () => {
    render(<TextField label="Puesto" value="Backend Engineer" maxLength={80} onChange={vi.fn()} />);

    expect(screen.getByRole('textbox', { name: 'Puesto' })).toHaveValue('Backend Engineer');
  });

  it('names achievement controls after the achievement, not the add button', () => {
    render(
      <ExperienceEditor
        experiences={[{ company: 'Acme', role: 'Dev', bullets: ['Shipped A', 'Shipped B'] }]}
        onChange={vi.fn()}
        onMove={vi.fn()}
        onRemove={vi.fn()}
        onMoveBullet={vi.fn()}
        onRemoveBullet={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'moveUp: bullet 2' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'remove: bullet 1' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /addBullet \d/ })).not.toBeInTheDocument();
  });
});

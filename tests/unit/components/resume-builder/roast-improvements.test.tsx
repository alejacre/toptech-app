import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { RoastImprovements } from '@/app/[locale]/(app)/resume-builder/_components/roast-improvements';

const content = {
  header: { name: 'Ada', headline: 'Data engineer' },
  summary: 'Busco contrato freelance remoto.',
  experiences: [{ company: 'Babbage', role: 'Engineer', bullets: ['Lideré la migración a dbt'] }],
  education: [],
  skills: ['SQL'],
  languages: [],
  certifications: [],
  customSections: [],
};

describe('RoastImprovements', () => {
  it('preselects the field the advice talks about and proposes on it', () => {
    const onPropose = vi.fn();
    render(
      <RoastImprovements
        quickWins={[
          { action: 'Reescribe el objetivo profesional desde cero.', after: 'Objetivo claro.', impact: 'alto' },
        ]}
        content={content}
        disabled={false}
        onPropose={onPropose}
      />,
    );

    const select = screen.getByRole('combobox', { name: /applyTo/ }) as HTMLSelectElement;
    expect(select.value).toBe('summary');
    fireEvent.click(screen.getByRole('button', { name: /propose/ }));
    expect(onPropose).toHaveBeenCalledWith(
      'summary',
      'Busco contrato freelance remoto.',
      'Reescribe el objetivo profesional desde cero.\nObjetivo claro.',
    );
    expect(screen.getByText(/done/)).toBeInTheDocument();
  });

  it('renders a task with no field to propose on as a checklist item', () => {
    const onPropose = vi.fn();
    render(
      <RoastImprovements
        quickWins={[{ action: 'Elimina la edad y la fecha de nacimiento.', after: '', impact: 'alto' }]}
        content={content}
        disabled={false}
        onPropose={onPropose}
      />,
    );

    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /propose/ })).not.toBeInTheDocument();
    expect(screen.getByText(/taskHint/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /markDone/ }));
    expect(screen.getByText(/done/)).toBeInTheDocument();
    expect(onPropose).not.toHaveBeenCalled();
  });

  it('asks the user to pick a field when a rewrite names a section the document lacks', () => {
    const onPropose = vi.fn();
    render(
      <RoastImprovements
        quickWins={[{ action: 'Añade tu nivel de idiomas con el marco europeo.', after: '', impact: 'medio' }]}
        content={content}
        disabled={false}
        onPropose={onPropose}
      />,
    );

    const button = screen.getByRole('button', { name: /propose/ });
    expect(button).toBeDisabled();
    const select = screen.getByRole('combobox', { name: /chooseTarget/ });
    fireEvent.change(select, { target: { value: 'experiences.0.bullets.0' } });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    expect(onPropose).toHaveBeenCalledWith('experiences.0.bullets.0', 'Lideré la migración a dbt', expect.any(String));
  });

  it('offers empty summary and headline as targets so a proposal can write them', () => {
    render(
      <RoastImprovements
        quickWins={[{ action: 'Reescribe el resumen profesional en primera persona.', after: '', impact: 'alto' }]}
        content={{ ...content, summary: '', header: {}, experiences: [], skills: [] }}
        disabled={false}
        onPropose={vi.fn()}
      />,
    );
    const select = screen.getByRole('combobox') as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['summary', 'header.headline']);
    expect(select.value).toBe('summary');
    expect(select.options[0].textContent).toMatch(/emptyField/);
  });
});

import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '../../../utils/render';
import { QuestionsPanel } from '@/app/[locale]/(app)/resume-builder/_components/material/questions-panel';

const questions = [
  {
    question: '¿A cuántas personas llegaban los informes?',
    why: 'Escala.',
    suggestion: '12 jefes de almacén',
    source: 'Evaluación.txt',
  },
  { question: '¿Cuánto tiempo ahorraste?', why: 'Resultado.', suggestion: '', source: '' },
];

function renderPanel(onRewrite = vi.fn()) {
  render(
    <QuestionsPanel
      open
      phase="ready"
      error={null}
      currentText="Hacía los informes semanales"
      questions={questions}
      onRewrite={onRewrite}
      onRetry={vi.fn()}
      onClose={vi.fn()}
    />,
  );
  return onRewrite;
}

describe('QuestionsPanel', () => {
  it('pre-fills answers found in the material and says where they came from', () => {
    renderPanel();
    expect(screen.getByLabelText(questions[0].question)).toHaveValue('12 jefes de almacén');
    expect(screen.getByLabelText(questions[1].question)).toHaveValue('');
    // Only the pre-filled answer says where it came from.
    expect(screen.getAllByText(/fromMaterial/)).toHaveLength(1);
  });

  it('sends only the answered questions, with what the person typed', () => {
    const onRewrite = renderPanel();
    fireEvent.change(screen.getByLabelText(questions[1].question), { target: { value: 'De 4 horas a 20 minutos' } });
    fireEvent.click(screen.getByRole('button', { name: /rewrite/ }));
    expect(onRewrite).toHaveBeenCalledWith([
      { question: questions[0].question, answer: '12 jefes de almacén' },
      { question: questions[1].question, answer: 'De 4 horas a 20 minutos' },
    ]);
  });
});

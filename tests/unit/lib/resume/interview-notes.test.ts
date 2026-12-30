// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { notesToBullets } from '@/lib/resume/interview-notes';

describe('notesToBullets', () => {
  it('keeps the person’s own words, one duty per line, the proudest first with its figure', () => {
    expect(
      notesToBullets({
        doing:
          'Hacía los informes semanales en Excel y Power BI, y limpiaba los datos de los almacenes.\nAtendía llamadas',
        proud: 'automaticé el informe de retrasos',
        metric: 'de 4 horas a 20 minutos',
      }),
    ).toEqual([
      'Automaticé el informe de retrasos (de 4 horas a 20 minutos)',
      'Hacía los informes semanales en Excel y Power BI',
      'Limpiaba los datos de los almacenes',
      'Atendía llamadas',
    ]);
  });

  it('drops fragments too short to be a duty and caps the list', () => {
    expect(notesToBullets({ doing: 'ok; vale; Preparaba pedidos', proud: '', metric: '' })).toEqual([
      'Preparaba pedidos',
    ]);
    const many = Array.from({ length: 30 }, (_, i) => `Tarea número ${i}`).join('\n');
    expect(notesToBullets({ doing: many, proud: '', metric: '' })).toHaveLength(15);
  });

  it('ignores a figure with nothing to attach it to', () => {
    expect(notesToBullets({ doing: '', proud: '', metric: '20 %' })).toEqual([]);
  });

  it('keeps every bullet under the server cap, cut at a word', () => {
    const long = Array.from({ length: 300 }, (_, i) => `palabra${i}`).join(' ');
    const [bullet] = notesToBullets({ doing: long, proud: '', metric: '' });
    expect(bullet.length).toBeLessThanOrEqual(600);
    expect(bullet.endsWith('…')).toBe(true);
    // Cut after a whole word, never inside one.
    expect(bullet).toMatch(/palabra\d+…$/u);
  });
});

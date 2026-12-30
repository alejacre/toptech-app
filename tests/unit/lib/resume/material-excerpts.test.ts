// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { selectMaterialExcerpts } from '@/lib/resume/material-excerpts';

const materials = [
  {
    title: 'README.md',
    text: '# BiciMAD forecast\n\nModelo en Python con datos abiertos de BiciMAD.\n\nLo usaron 30 compañeros para planificar rutas.\n\nLicencia MIT.',
  },
  {
    title: 'Evaluación 2024.txt',
    text: 'Logística Centro\n\nAutomatizó el informe semanal de retrasos: pasó de 4 horas a 20 minutos.',
  },
  { title: 'Receta.txt', text: 'Tortilla de patatas con cebolla.' },
];

describe('selectMaterialExcerpts', () => {
  it('keeps the paragraphs that share words with the text being improved, with their source', () => {
    const excerpts = selectMaterialExcerpts(
      materials,
      'Automaticé el informe semanal de retrasos en Logística Centro',
      2000,
    );
    expect(excerpts[0]).toEqual({
      title: 'Evaluación 2024.txt',
      text: expect.stringContaining('4 horas a 20 minutos'),
    });
    expect(excerpts.map((e) => e.title)).not.toContain('Receta.txt');
  });

  it('stays within the character budget and returns nothing without overlap', () => {
    const excerpts = selectMaterialExcerpts(materials, 'modelo Python BiciMAD compañeros', 80);
    expect(excerpts.reduce((n, e) => n + e.text.length, 0)).toBeLessThanOrEqual(80);
    expect(selectMaterialExcerpts(materials, 'cocina japonesa', 2000)).toEqual([]);
  });

  it('keeps looking past a short paragraph instead of stopping', () => {
    const excerpts = selectMaterialExcerpts(
      [{ title: 'n.md', text: 'Python sí.\n\nModelo en Python con 30 usuarios de BiciMAD y datos abiertos.' }],
      'Python BiciMAD usuarios modelo',
      2000,
    );
    expect(excerpts[0].text).toContain('30 usuarios');
    expect(excerpts[0].text).toContain('Python sí.');
  });
});

// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { bodyContext, formatSalaryGap, getDiagnosticCopy } from '@/lib/career-diagnostic/copy';

const copy = getDiagnosticCopy('es');

describe('formatSalaryGap', () => {
  it('writes euros the Spanish way', () => {
    expect(formatSalaryGap(17_500)).toBe('unos 17.500 €');
    expect(formatSalaryGap(70_000)).toBe('unos 70.000 €');
  });
});

describe('result bodies', () => {
  it('quote the long-form data back', () => {
    const a = bodyContext(copy, [
      { questionId: 'channel', optionId: 'referral' },
      { questionId: 'applications', optionId: 'a31to60' },
      { questionId: 'interviews', optionId: 'i0' },
    ]);
    expect(copy.segments.A.body(a)).toMatch(
      /^Aplicas por referidos y aun así, de 31-60 candidaturas, solo has tenido 0 entrevistas\. Cuando el canal es bueno/,
    );

    const c = bodyContext(copy, [
      { questionId: 'experience', optionId: 'y10to15' },
      { questionId: 'area', optionId: 'data' },
    ]);
    expect(copy.segments.C.body(c)).toMatch(/^Llevas entre 10 y 15 años trabajando en datos y no tienes claro/);

    const d = bodyContext(copy, [{ questionId: 'interviews', optionId: 'i3to5' }]);
    expect(copy.segments.D.body(d)).toMatch(/^Has tenido 3-5 entrevistas en 3 meses, así que el CV funciona;/);

    const e = bodyContext(copy, [{ questionId: 'brakes', optionId: 'layoffs' }], 17_500);
    expect(copy.segments.E.body(e)).toBe(
      'Quieres cambiar, pero con la que está cayendo, prefieres no moverte. Es lógico: tienes algo que perder. Pero quedarte también tiene un precio: unos 17.500 € al año.',
    );
  });

  it('fall back to the short-form wording without that data', () => {
    const short = bodyContext(copy, [{ questionId: 'experience', optionId: 'y6to9' }]);
    expect(copy.segments.A.body(short)).toMatch(/^Cuando no te llaman, el fallo/);
    expect(copy.segments.C.body(short)).toMatch(/^Llevas entre 6 y 9 años trabajando y no tienes claro/);
    expect(copy.segments.D.body(short)).toMatch(/^El CV funciona;/);
    expect(copy.segments.D.body(bodyContext(copy, [{ questionId: 'interviews', optionId: 'i0' }]))).toMatch(
      /^El CV funciona;/,
    );
    expect(copy.segments.E.body(bodyContext(copy, [{ questionId: 'brakes', optionId: 'none' }]))).toBe(
      'Quieres cambiar, pero todavía no te has lanzado. Es lógico: tienes algo que perder. Pero quedarte también tiene un precio.',
    );
    expect(copy.segments.C.body(bodyContext(copy, [{ questionId: 'area', optionId: 'other' }]))).toMatch(
      /^Llevas entre 3 y 5 años trabajando y no/,
    );
  });
});

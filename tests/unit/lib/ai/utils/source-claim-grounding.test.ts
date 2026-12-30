// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createSourceClaimChecker } from '@/lib/ai/utils/source-claim-grounding';

describe('source claim grounding evidence', () => {
  it('reuses one evidence snapshot without changing claim verdicts', () => {
    const source = 'Data Engineer at Example using Python. Reduced latency by 20% in 2024.';
    const checkClaim = createSourceClaimChecker(source);
    const supported = 'Developed Python systems at Example in 2024 and reduced latency by 20%.';
    const unsupported = 'Developed Kubernetes systems at Example in 2024.';

    expect(checkClaim(supported)).toBeNull();
    expect(checkClaim(unsupported)).toEqual({ category: 'technology' });
    expect(checkClaim('Reduced latency by 40% in 2024.')).toEqual({ category: 'metric' });
  });

  describe('employers written with a legal form', () => {
    // The captures stop at the first period, so `Empresa S.L.` used to leave the
    // residue `S` as a claimed employer and every Spanish company with a legal
    // form was reported unsupported. This is the primary market.
    const source = `Analista de Datos — Empresa S.L. (03/2023 - Actualidad)
Colaboré en la migración del reporting a dbt.
Becaria de Analítica — Globex Iberia (09/2022 - 02/2023)`;

    it.each([
      ['Analista de Datos en Empresa S.L., colaboré en la migración a dbt.'],
      ['Analista de Datos en Empresa, colaboré en la migración a dbt.'],
      ['Becaria de Analítica en Globex Iberia, preparé cuadros de mando.'],
    ])('grounds %s', (claim) => {
      expect(createSourceClaimChecker(source)(claim)).toBeNull();
    });

    it('still reports an employer the CV never names', () => {
      expect(createSourceClaimChecker(source)('Analista de Datos en Initech S.L., migré el reporting.')).toEqual({
        category: 'employer',
      });
    });

    it('grounds a possessive or hyphenated employer the CV names', () => {
      // `Globex's` normalizes to the two-word string `globex s`, which is never a
      // token in the source set.
      const source = `Backend Lead · Globex · Lisbon | January 2023 – Present
Shipped production services for Globex's internal teams.
Data Analyst — Wayne-Stark Industrial Partners (2019 - 2021)`;
      const check = createSourceClaimChecker(source);
      expect(check("Shipped production services for Globex's internal teams.")).toBeNull();
      expect(check('Shipped production services for Globex’s internal teams.')).toBeNull();
      expect(check('Data Analyst at Wayne-Stark Industrial Partners, built the reporting layer.')).toBeNull();
      expect(check("Shipped production services for Initech's internal teams.")).toEqual({ category: 'employer' });
    });

    it('does not read a compact date range as an employer', () => {
      const dated = createSourceClaimChecker('Analista de Datos - 2021 - 2024. Migré el reporting a dbt.');
      expect(dated('Analista de Datos - 2021-2024: migré el reporting a dbt.')).toBeNull();
      expect(dated('Analista de Datos - 2019-2020: migré el reporting a dbt.')).toEqual({ category: 'date' });
    });
  });

  describe('certifications listed under a section heading', () => {
    // A CV writes the heading and the bare names on separate lines, so the
    // segment carrying the name does not itself read as a certification claim.
    const source = `CERTIFICACIONES
dbt Fundamentals (2024)
Google Cloud Professional Data Engineer — en curso`;

    it('grounds a rewrite that adds the section label', () => {
      expect(createSourceClaimChecker(source)('Certificaciones: dbt Fundamentals')).toBeNull();
    });

    it('grounds the bare certification name', () => {
      expect(createSourceClaimChecker(source)('dbt Fundamentals (2024)')).toBeNull();
    });

    it('still reports a certification the CV never lists', () => {
      expect(createSourceClaimChecker(source)('Certificaciones: AWS Solutions Architect')).toEqual({
        category: 'certification',
      });
    });

    it('still reports an in-progress certification claimed as obtained', () => {
      expect(
        createSourceClaimChecker(source)('Certificación Google Cloud Professional Data Engineer obtenida.'),
      ).toEqual({ category: 'certification' });
    });
  });
});

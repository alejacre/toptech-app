// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { discardsOnMap, normalizeSelfMapRoles, roleKey } from '@/lib/self-mapping/normalize';

const role = (title: string, fit: number, extra: Record<string, unknown> = {}) => ({
  title,
  fit,
  why: `Why ${title}`,
  transferableSkills: [{ market: 'Account management', evidence: 'Managed 40 families' }],
  atsKeywords: ['Customer Success'],
  salary: { min: 30000, max: 40000, currencyCode: 'EUR' },
  companies: [{ name: 'Factorial', why: 'Scaling CS team' }],
  contactTitles: ['Head of Customer Success'],
  ...extra,
});

describe('normalizeSelfMapRoles', () => {
  it('orders roles by fit, best first, with fit rounded into 0-100', () => {
    const roles = normalizeSelfMapRoles([role('B', 61.6), role('A', 140), role('C', -5)], []);
    expect(roles.map((r) => [r.title, r.fit])).toEqual([
      ['A', 100],
      ['B', 62],
      ['C', 0],
    ]);
  });

  it('drops a role the user discarded, whatever its casing or spacing', () => {
    const roles = normalizeSelfMapRoles(
      [role('Profesor de FP', 90), role('Customer Success Manager', 80)],
      [{ title: '  profesor de fp ', reason: 'No quiero volver a la docencia' }],
    );
    expect(roles.map((r) => r.title)).toEqual(['Customer Success Manager']);
  });

  it('keeps one row per title and at most 20 roles', () => {
    const many = Array.from({ length: 25 }, (_, i) => role(`Role ${i}`, 50));
    expect(normalizeSelfMapRoles([role('CSM', 70), role('csm', 60), ...many], [])).toHaveLength(20);
    expect(normalizeSelfMapRoles([role('CSM', 70), role('csm', 60)], []).map((r) => r.fit)).toEqual([70]);
  });

  it('caps every list so a long answer cannot bloat the saved row', () => {
    const [r] = normalizeSelfMapRoles(
      [
        role('CSM', 70, {
          transferableSkills: Array.from({ length: 9 }, (_, i) => ({ market: `m${i}`, evidence: `e${i}` })),
          atsKeywords: Array.from({ length: 30 }, (_, i) => `k${i}`),
          companies: Array.from({ length: 9 }, (_, i) => ({ name: `c${i}`, why: 'w' })),
          contactTitles: Array.from({ length: 9 }, (_, i) => `t${i}`),
        }),
      ],
      [],
    );
    expect(r!.transferableSkills).toHaveLength(5);
    expect(r!.atsKeywords).toHaveLength(12);
    expect(r!.companies).toHaveLength(5);
    expect(r!.contactTitles).toHaveLength(4);
  });

  it('keeps a salary only when it is a positive range, and orders it', () => {
    const [swapped] = normalizeSelfMapRoles(
      [role('A', 70, { salary: { min: 45000, max: 30000, currencyCode: 'EUR' } })],
      [],
    );
    expect(swapped!.salary).toEqual({ min: 30000, max: 45000, currencyCode: 'EUR' });
    const [none] = normalizeSelfMapRoles([role('A', 70, { salary: { min: 0, max: 0, currencyCode: 'EUR' } })], []);
    expect(none!.salary).toBeUndefined();
  });

  it('drops roles without a title', () => {
    expect(normalizeSelfMapRoles([role('   ', 90), role('CSM', 70)], [])).toHaveLength(1);
  });
});

describe('roleKey', () => {
  it('matches titles regardless of case, accents and spacing', () => {
    expect(roleKey('  Diseñador  UX ')).toBe(roleKey('disenador ux'));
  });
});

describe('discardsOnMap', () => {
  it('keeps only discards that name a role on the map, once each', () => {
    const roles = [{ title: 'Data Analyst' }, { title: 'Product Analyst' }];
    const kept = discardsOnMap(roles, [
      { title: 'data analyst', reason: 'a' },
      { title: 'Data  Analyst', reason: 'dup' },
      { title: 'Chef', reason: 'not on the map' },
      { title: 'Product Analyst', reason: 'b' },
    ]);
    expect(kept.map((d) => d.reason)).toEqual(['a', 'b']);
  });
});

// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildVerifiedDateFacts, extractCvDateMentions, hasExplicitCvDateToken } from '@/lib/ai/utils/cv-date-facts';

const SUNDAY_AUGUST_23_2026 = new Date(2026, 7, 23, 12);

describe('CV date facts', () => {
  it('classifies every reported regression date as past on 23 August 2026', () => {
    const mentions = extractCvDateMentions(
      'mayo 2025 - junio 2026; Marzo 2026 - Actualidad; nov 2025 - abr 2026; 07/2026; 19/08/2026',
      SUNDAY_AUGUST_23_2026,
    );

    expect(mentions.filter((mention) => mention.raw !== '2026' && mention.raw !== '2025')).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ raw: 'mayo 2025', relation: 'past' }),
        expect.objectContaining({ raw: 'junio 2026', relation: 'past' }),
        expect.objectContaining({ raw: 'Marzo 2026', relation: 'past' }),
        expect.objectContaining({ raw: 'nov 2025', relation: 'past' }),
        expect.objectContaining({ raw: 'abr 2026', relation: 'past' }),
        expect.objectContaining({ raw: '07/2026', relation: 'past' }),
        expect.objectContaining({ raw: '19/08/2026', relation: 'past' }),
      ]),
    );
  });

  it('distinguishes current and future dates', () => {
    const facts = buildVerifiedDateFacts('Agosto 2026, septiembre 2026 y 2027', SUNDAY_AUGUST_23_2026);

    expect(facts).toContain('"Agosto 2026" => CURRENT');
    expect(facts).toContain('"septiembre 2026" => FUTURE');
    expect(facts).toContain('"2027" => FUTURE');
    expect(facts).not.toContain('"2026" => CURRENT');
  });

  it('supports ISO, US numeric, and full textual dates', () => {
    const mentions = extractCvDateMentions(
      '08/19/2026; 2026-09-01; September 1, 2026; 1 septembre 2026',
      SUNDAY_AUGUST_23_2026,
    );

    expect(mentions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ raw: '08/19/2026', relation: 'past', month: 8, day: 19 }),
        expect.objectContaining({ raw: '2026-09-01', relation: 'future', month: 9, day: 1 }),
        expect.objectContaining({ raw: 'September 1, 2026', relation: 'future', month: 9, day: 1 }),
        expect.objectContaining({ raw: '1 septembre 2026', relation: 'future', month: 9, day: 1 }),
      ]),
    );
  });

  it('treats ambiguous numeric dates as unknown without extracting their bare year', () => {
    const mentions = extractCvDateMentions('Inicio previsto: 09/01/2026', SUNDAY_AUGUST_23_2026);

    expect(mentions).toEqual([]);
    expect(hasExplicitCvDateToken('Inicio previsto: 09/01/2026')).toBe(true);
  });
});

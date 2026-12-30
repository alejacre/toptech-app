// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { formatEur } from '@/lib/utils/format-price';

// Intl separates the amount and the symbol with a (narrow) no-break space;
// normalise it so the assertions read like the copy.
const plain = (value: string) => value.replace(/[  ]/g, ' ');

describe('formatEur', () => {
  it.each([
    ['es', '150 €'],
    ['fr', '150 €'],
    ['it', '150 €'],
    ['en', '€150'],
  ])('writes whole amounts in the %s convention', (locale, expected) => {
    expect(plain(formatEur(150, locale))).toBe(expected);
  });

  it('keeps two decimals with the locale separator for fractional amounts', () => {
    expect(plain(formatEur(19.99, 'es'))).toBe('19,99 €');
    expect(plain(formatEur(19.99, 'en'))).toBe('€19.99');
  });

  it('never breaks the amount from its symbol across lines', () => {
    expect(formatEur(500, 'es')).toMatch(/500[  ]€/);
  });
});

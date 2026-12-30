// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { confirmationMatches } from '../../../convex/lib/accountDeletion';

describe('confirmationMatches', () => {
  it('accepts the confirmation word in any case or the account email', () => {
    expect(confirmationMatches(' eliminar ', undefined)).toBe(true);
    expect(confirmationMatches('Ana@Example.com ', 'ana@example.com')).toBe(true);
  });

  it('rejects anything else, an empty email match included', () => {
    expect(confirmationMatches('ana@example.com', 'bo@example.com')).toBe(false);
    expect(confirmationMatches('', '')).toBe(false);
    expect(confirmationMatches('borrar', undefined)).toBe(false);
  });
});

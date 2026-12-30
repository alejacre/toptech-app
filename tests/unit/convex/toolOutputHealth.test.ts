// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { hasCorruptToolInput } from '../../../convex/lib/toolOutputHealth';

/**
 * Guards the detector for the intermittent claude-sonnet-5 corruption where the
 * tool call is emitted as pseudo-XML (`<parameter name="...">`) instead of JSON.
 * The fixtures mirror the exact shape observed in production LinkedIn analyses:
 * scalar top-level fields survive, nested objects/arrays arrive as XML strings.
 */
describe('hasCorruptToolInput', () => {
  it('flags a nested field carrying the XML tool-call marker', () => {
    // The real wreck: overallScore survived, subscores became an XML string,
    // and sub-fields leaked up as extra top-level keys.
    const corrupt = {
      overallScore: 78,
      recruiterAppeal: 85,
      keywordOptimization: 68,
      subscores: '\n<parameter name="firstImpression">62',
      sections: '\n<parameter name="sections">[\n  {\n    "name": "Headline",',
      benchmarks: '\n<parameter name="vsIndustryAverage">top',
    };
    expect(hasCorruptToolInput(corrupt)).toBe(true);
  });

  it('flags the marker inside a real nested object (not just top level)', () => {
    expect(hasCorruptToolInput({ a: { b: { c: 'x<parameter name="y">1' } } })).toBe(true);
  });

  it('flags the marker inside an array element', () => {
    expect(hasCorruptToolInput({ items: ['ok', '<parameter name="z">9'] })).toBe(true);
  });

  it('passes a well-formed analysis with real nested objects', () => {
    const clean = {
      overallScore: 58,
      sevenSecondVerdict: 'Perfil sólido pero genérico',
      subscores: { firstImpression: 68, recruiterAppeal: 52, keywordOptimization: 45 },
      sections: [{ name: 'Headline', score: 55, goods: ['g'], issues: ['i'], suggestions: ['s'] }],
      keywordAnalysis: { found: ['SQL'], missing: ['AWS'], tip: 't' },
    };
    expect(hasCorruptToolInput(clean)).toBe(false);
  });

  it('does not false-positive on prose that merely mentions parameters', () => {
    expect(hasCorruptToolInput({ tip: 'Add a name parameter to your headline' })).toBe(false);
  });

  it('tolerates non-object input', () => {
    expect(hasCorruptToolInput(null)).toBe(false);
    expect(hasCorruptToolInput(undefined)).toBe(false);
    expect(hasCorruptToolInput('plain string')).toBe(false);
    expect(hasCorruptToolInput(42)).toBe(false);
  });
});

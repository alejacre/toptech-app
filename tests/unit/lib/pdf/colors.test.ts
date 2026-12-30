// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { PDF_FEATURE_COLORS, PDF_SCORE_COLORS, PDF_BASE_COLORS, PDF_TONES, getScoreColor } from '@/lib/pdf/colors';

const HEX = /^#[0-9A-Fa-f]{6}$/;
const HEX_WITH_ALPHA = /^#[0-9A-Fa-f]{6}(?:[0-9A-Fa-f]{2})?$/;

describe('pdf colors', () => {
  it('every feature tone and base colour is a valid hex colour (react-pdf cannot resolve CSS vars)', () => {
    for (const [feature, tone] of Object.entries(PDF_FEATURE_COLORS)) {
      for (const color of Object.values(tone)) expect(color, feature).toMatch(HEX_WITH_ALPHA);
    }
    for (const color of Object.values(PDF_BASE_COLORS)) {
      expect(color).toMatch(HEX);
    }
  });

  it('mirrors the web identity: off-white page, dark grey text, teal accent with dark teal text', () => {
    expect(PDF_BASE_COLORS.background).toBe('#FBFAF8');
    expect(PDF_BASE_COLORS.foreground).toBe('#2B2D31');
    expect(PDF_BASE_COLORS.accent).toBe('#5ABBBD');
    for (const tone of Object.values(PDF_FEATURE_COLORS)) {
      expect(tone).toBe(PDF_TONES.accent);
    }
    expect(PDF_TONES.accent.fill).toBe(PDF_BASE_COLORS.accent);
    expect(PDF_TONES.accent.text).toBe(PDF_BASE_COLORS.accentText);
  });

  it('getScoreColor maps score ranges to the traffic-light palette', () => {
    expect(getScoreColor(90)).toBe(PDF_SCORE_COLORS.success);
    expect(getScoreColor(0)).toBe(PDF_SCORE_COLORS.danger);
    // Every possible score resolves to one of the three colors
    for (const score of [0, 25, 50, 65, 75, 100]) {
      expect(Object.values(PDF_SCORE_COLORS)).toContain(getScoreColor(score));
    }
  });

  it('derives tints and borders by appending an alpha channel to the tone colour', () => {
    expect(PDF_TONES.success.text).toBe(PDF_SCORE_COLORS.success);
    expect(PDF_TONES.success.tint).toBe(`${PDF_SCORE_COLORS.success}1A`);
    expect(PDF_TONES.danger.border).toBe(`${PDF_SCORE_COLORS.danger}4D`);
  });
});

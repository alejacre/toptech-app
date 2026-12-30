// @vitest-environment node
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const register = vi.hoisted(() => vi.fn());

vi.mock('server-only', () => ({}));
vi.mock('@react-pdf/renderer', () => ({ Font: { register } }));

import { registerPdfFonts } from '@/lib/pdf/fonts';
import { PDF_LOGO_PATH } from '@/lib/pdf/server-assets';

// fontkit is the parser @react-pdf/renderer itself uses; it ships no types.
const fontkit = createRequire(import.meta.url)('fontkit') as {
  openSync(path: string): { hasGlyphForCodePoint(codePoint: number): boolean };
};

type Registration = { family: string; fonts: Array<{ src: string; fontWeight: number }> };
let registrations: Registration[] = [];

describe('server PDF assets', () => {
  it('registers every font once from absolute local public paths', () => {
    registerPdfFonts();
    registerPdfFonts();

    expect(register).toHaveBeenCalledTimes(4);
    registrations = register.mock.calls.map(([registration]) => registration as Registration);
    const sources = registrations.flatMap((registration) => registration.fonts.map((font) => font.src));
    expect(sources).toHaveLength(9);
    for (const source of sources) {
      expect(path.isAbsolute(source)).toBe(true);
      expect(source).toContain(`${path.sep}public${path.sep}fonts${path.sep}`);
      expect(existsSync(source)).toBe(true);
    }

    // Reports use Aspekta in the three identity weights, as TTF files react-pdf can read
    const aspekta = registrations.find((registration) => registration.family === 'Aspekta');
    expect(aspekta?.fonts.map((font) => font.fontWeight)).toEqual([400, 700, 800]);
    for (const font of aspekta?.fonts ?? []) expect(font.src).toMatch(/\.ttf$/);
  });

  it('covers Central European letters in every CV heading weight across Montserrat and its fallback', () => {
    // registerPdfFonts runs once per process; reuse what the first test captured.
    const headingFiles = registrations
      .filter((registration) => registration.family === 'Montserrat' || registration.family === 'MontserratLatinExt')
      .flatMap((registration) => registration.fonts);

    for (const weight of [600, 700]) {
      const fonts = headingFiles.filter((font) => font.fontWeight === weight).map((font) => fontkit.openSync(font.src));
      expect(fonts).toHaveLength(2);
      const missing = [...'ŁłŚśČčȘșĞğŐőŻżŽžĀāŌōÉéÑñ'].filter(
        (letter) => !fonts.some((font) => font.hasGlyphForCodePoint(letter.codePointAt(0)!)),
      );
      expect(missing).toEqual([]);
    }
  });

  it('covers all of Latin Extended-A and Romanian comma letters in CV body text', () => {
    const body = registrations
      .filter((registration) => registration.family === 'OpenSauceSans' || registration.family === 'MontserratLatinExt')
      .flatMap((registration) => registration.fonts)
      .filter((font) => font.fontWeight === 400)
      .map((font) => fontkit.openSync(font.src));
    expect(body).toHaveLength(2);

    const letters = [...Array.from({ length: 0x180 - 0x100 }, (_, i) => 0x100 + i), 0x218, 0x219, 0x21a, 0x21b];
    const missing = letters.filter((code) => !body.some((font) => font.hasGlyphForCodePoint(code)));
    expect(missing.map((code) => String.fromCodePoint(code))).toEqual([]);
  });

  it('uses an absolute local public path for the PDF logo', () => {
    expect(path.isAbsolute(PDF_LOGO_PATH)).toBe(true);
    expect(PDF_LOGO_PATH).toContain(`${path.sep}public${path.sep}images${path.sep}`);
    expect(existsSync(PDF_LOGO_PATH)).toBe(true);
  });
});

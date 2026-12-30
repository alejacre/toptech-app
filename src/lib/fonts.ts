import localFont from 'next/font/local';

// Brand typeface (SIL OFL 1.1, see src/app/fonts/aspekta/LICENSE.txt). Only the three
// weights of the visual identity ship: Regular text, Bold subtitles, ExtraBold titles.
const aspekta = localFont({
  src: [
    { path: '../app/fonts/aspekta/Aspekta-400.woff2', weight: '400', style: 'normal' },
    { path: '../app/fonts/aspekta/Aspekta-700.woff2', weight: '700', style: 'normal' },
    { path: '../app/fonts/aspekta/Aspekta-800.woff2', weight: '800', style: 'normal' },
  ],
  variable: '--font-aspekta',
  display: 'swap',
});

// Aspekta has no macron, so TŌPTĒCH fell back to Arial for Ō and Ē. This supplement holds
// only the macron vowels Āā Ēē Īī Ōō Ūū, drawn from Aspekta's letters
// (scripts/fonts/build-macron-fallback.py, which prints the unicode-range below).
// It goes first in the stack because every other character falls through to Aspekta; with a
// generated fallback it would catch them instead, hence adjustFontFallback: false.
const macrons = localFont({
  src: [
    { path: '../app/fonts/aspekta/TopTechMacrons-400.woff2', weight: '400', style: 'normal' },
    { path: '../app/fonts/aspekta/TopTechMacrons-700.woff2', weight: '700', style: 'normal' },
    { path: '../app/fonts/aspekta/TopTechMacrons-800.woff2', weight: '800', style: 'normal' },
  ],
  variable: '--font-macrons',
  display: 'swap',
  adjustFontFallback: false,
  // Stays preloaded (~4 KB for all weights): the navbar wordmark is on every page and would
  // otherwise swap from Arial on first paint.
  declarations: [
    { prop: 'unicode-range', value: 'U+0100, U+0101, U+0112, U+0113, U+012A, U+012B, U+014C, U+014D, U+016A, U+016B' },
  ],
});

// Every <html> root needs both: --font-sans/--font-display start with --font-macrons.
export const fontVariables = `${macrons.variable} ${aspekta.variable}`;

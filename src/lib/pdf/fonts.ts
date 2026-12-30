import 'server-only';

import { Font } from '@react-pdf/renderer';
import { getPdfPublicAssetPath } from './server-assets';

let fontsRegistered = false;

export function registerPdfFonts(): void {
  if (fontsRegistered) return;

  // Report PDFs: Aspekta (SIL OFL, public/fonts/Aspekta-LICENSE.txt). react-pdf
  // reads TTF/WOFF, not the WOFF2 files the web ships.
  Font.register({
    family: 'Aspekta',
    fonts: [
      { src: getPdfPublicAssetPath('fonts', 'Aspekta-400.ttf'), fontWeight: 400 },
      { src: getPdfPublicAssetPath('fonts', 'Aspekta-700.ttf'), fontWeight: 700 },
      { src: getPdfPublicAssetPath('fonts', 'Aspekta-800.ttf'), fontWeight: 800 },
    ],
  });

  // The user's own CV (resume-document-pdf) keeps its document fonts: only the
  // weights it uses are registered. Montserrat (SIL OFL,
  // public/fonts/Montserrat-LICENSE.txt) ships as Fontsource subsets; react-pdf
  // takes one file per weight, so the latin-ext subset is its own family and the
  // template lists it as a fallback for Ł, ś, č, ș, ğ, ő and the like. Its 400
  // weight backs Open Sauce Sans body text, whose only Fontsource subset lacks
  // đ, ħ, ŋ, ĉ and the rest of Latin Extended-A it does not draw.
  Font.register({
    family: 'Montserrat',
    fonts: [
      { src: getPdfPublicAssetPath('fonts', 'montserrat-latin-600-normal.woff'), fontWeight: 600 },
      { src: getPdfPublicAssetPath('fonts', 'montserrat-latin-700-normal.woff'), fontWeight: 700 },
    ],
  });

  Font.register({
    family: 'MontserratLatinExt',
    fonts: [
      { src: getPdfPublicAssetPath('fonts', 'montserrat-latin-ext-400-normal.woff'), fontWeight: 400 },
      { src: getPdfPublicAssetPath('fonts', 'montserrat-latin-ext-600-normal.woff'), fontWeight: 600 },
      { src: getPdfPublicAssetPath('fonts', 'montserrat-latin-ext-700-normal.woff'), fontWeight: 700 },
    ],
  });

  Font.register({
    family: 'OpenSauceSans',
    fonts: [{ src: getPdfPublicAssetPath('fonts', 'open-sauce-sans-latin-400-normal.woff'), fontWeight: 400 }],
  });

  fontsRegistered = true;
}

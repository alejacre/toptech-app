// Single source of truth for email colors and fonts, used by the shared email
// shell (convex/lib/email/document.ts), every Convex email template and the
// newsletter-preview-modal. Only the internal digests (error and AI spend)
// still keep their own palettes.
// Keep it import-free: Convex bundles it.
// Email clients cannot read CSS variables, so the light-theme tokens in
// src/app/globals.css are mirrored here as hex values.
export const EMAIL_COLORS = {
  /** --background: off-white page */
  background: '#FBFAF8',
  card: '#FFFFFF',
  /** --accent: teal for fills and highlights only */
  accent: '#5ABBBD',
  /** Content on a solid accent fill uses dark grey, never white (--accent-foreground) */
  accentForeground: '#2B2D31',
  /** --accent-link: dark teal for teal text and links (plain accent text fails AA) */
  accentText: '#227577',
  accentLight: '#E8F7F7',
  /** --foreground: dark grey text instead of black */
  text: '#2B2D31',
  /** --muted-foreground */
  muted: '#5D6068',
  /** Web borders are foreground at 12% over the background */
  border: '#E2E1E0',
  // Status tones (--success, --warning, --destructive) with 10% and 30% tints
  success: '#1B6E47',
  successLight: '#E8F1ED',
  successBorder: '#BBD4C8',
  warning: '#9C4A08',
  warningLight: '#F5EDE6',
  warningBorder: '#E1C9B5',
  danger: '#B92727',
  dangerLight: '#F8E9E9',
  dangerBorder: '#EABEBE',
} as const;

// Aspekta leads the stack for clients that have it; everyone else falls back
// to the system UI font, since email clients cannot load webfonts reliably.
const EMAIL_SANS =
  "Aspekta, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";

export const EMAIL_FONTS = {
  heading: EMAIL_SANS,
  body: EMAIL_SANS,
} as const;

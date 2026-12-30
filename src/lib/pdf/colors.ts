import { getScoreTone, type FeatureKey } from '@/lib/constants/design-tokens';

// react-pdf cannot read CSS variables, so the light-theme tokens in
// src/app/globals.css are mirrored here as hex values.
export const PDF_BASE_COLORS = {
  /** --background: off-white page */
  background: '#FBFAF8',
  /** --foreground: dark grey text instead of black */
  foreground: '#2B2D31',
  /** --muted-foreground: secondary text (AA on background and card) */
  muted: '#5D6068',
  /** --card: quiet surface */
  card: '#F6F3EF',
  /** Web borders are foreground at 12% over the background */
  border: '#E2E1E0',
  /** --accent: teal for fills and highlights only */
  accent: '#5ABBBD',
  /** --accent-link: dark teal for teal text (plain accent text fails AA) */
  accentText: '#227577',
} as const;

// Same status tones as the web (globals.css --success/--warning/--destructive)
export const PDF_SCORE_COLORS = {
  success: '#1B6E47',
  warning: '#9C4A08',
  danger: '#B92727',
} as const;

export function getScoreColor(score: number): string {
  return PDF_SCORE_COLORS[getScoreTone(score)];
}

function withAlpha(hex: string, alpha: string): string {
  return `${hex}${alpha}`;
}

/** One colour role set, mirroring STATUS_COLORS on the web (text, bg, bg/10, border/30). */
export interface PdfTone {
  text: string;
  fill: string;
  tint: string;
  border: string;
}

function tone(text: string, fill: string = text): PdfTone {
  return { text, fill, tint: withAlpha(fill, '1A'), border: withAlpha(fill, '4D') };
}

export const PDF_TONES = {
  accent: tone(PDF_BASE_COLORS.accentText, PDF_BASE_COLORS.accent),
  success: tone(PDF_SCORE_COLORS.success),
  warning: tone(PDF_SCORE_COLORS.warning),
  danger: tone(PDF_SCORE_COLORS.danger),
} as const satisfies Record<string, PdfTone>;

// Report PDFs follow the web identity: every tool uses the brand teal. The key
// is kept so a tool can be restyled in one place.
export const PDF_FEATURE_COLORS: Record<FeatureKey, PdfTone> = {
  cv: PDF_TONES.accent,
  salary: PDF_TONES.accent,
  linkedin: PDF_TONES.accent,
  interview: PDF_TONES.accent,
  coverLetter: PDF_TONES.accent,
  resume: PDF_TONES.accent,
  selfMap: PDF_TONES.accent,
  jobTracker: PDF_TONES.accent,
  profile: PDF_TONES.accent,
  resources: PDF_TONES.accent,
};

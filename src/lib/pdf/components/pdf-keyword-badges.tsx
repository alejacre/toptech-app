import { View } from '@react-pdf/renderer';
import { PDF_TONES, type PdfTone } from '../colors';
import { pdfStyles } from '../styles';
import { PdfBadge } from './pdf-badge';

interface PdfKeywordBadgesProps {
  items: string[];
  variant: 'found' | 'missing' | 'accent';
}

const VARIANT_TONE: Record<PdfKeywordBadgesProps['variant'], PdfTone> = {
  found: PDF_TONES.success,
  missing: PDF_TONES.danger,
  accent: PDF_TONES.accent,
};

export function PdfKeywordBadges({ items, variant }: PdfKeywordBadgesProps) {
  if (items.length === 0) return null;
  const tone = VARIANT_TONE[variant];

  return (
    <View style={[pdfStyles.row, { flexWrap: 'wrap', gap: 3 }]}>
      {items.map((kw, i) => (
        <PdfBadge key={i} tone={tone}>
          {kw}
        </PdfBadge>
      ))}
    </View>
  );
}

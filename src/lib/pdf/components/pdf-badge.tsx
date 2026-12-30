import { View, Text } from '@react-pdf/renderer';
import type { PdfTone } from '../colors';
import { pdfStyles, type PdfStyle } from '../styles';

interface PdfBadgeProps {
  tone: PdfTone;
  style?: PdfStyle;
  children: string;
}

export function PdfBadge({ tone, style, children }: PdfBadgeProps) {
  return (
    <View style={[pdfStyles.badge, { backgroundColor: tone.tint }, style ?? {}]}>
      <Text style={{ fontSize: 7, color: tone.text }}>{children}</Text>
    </View>
  );
}

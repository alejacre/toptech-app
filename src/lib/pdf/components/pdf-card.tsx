import { View } from '@react-pdf/renderer';
import type { ReactNode } from 'react';
import type { PdfTone } from '../colors';
import { pdfStyles, type PdfStyle } from '../styles';

interface PdfCardProps {
  /** Tints the border with the tone (border/30 on the web) */
  tone?: PdfTone;
  /** react-pdf `wrap`: `false` keeps the card on one page */
  wrap?: boolean;
  style?: PdfStyle;
  children: ReactNode;
}

export function PdfCard({ tone, wrap = true, style, children }: PdfCardProps) {
  return (
    <View style={[pdfStyles.card, tone ? { borderColor: tone.border } : {}, style ?? {}]} wrap={wrap}>
      {children}
    </View>
  );
}

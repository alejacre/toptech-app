import { View, Text } from '@react-pdf/renderer';
import type { ReactNode } from 'react';
import { pdfStyles, type PdfStyle } from '../styles';

interface PdfLabeledProps {
  label: string;
  style?: PdfStyle;
  children: ReactNode;
}

/** Muted label above a value, a list or badges inside a card */
export function PdfLabeled({ label, style, children }: PdfLabeledProps) {
  return (
    <View style={style ?? {}}>
      <Text style={[pdfStyles.muted, pdfStyles.label]}>{label}</Text>
      {children}
    </View>
  );
}

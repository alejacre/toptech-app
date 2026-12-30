import { Text } from '@react-pdf/renderer';
import type { ReactNode } from 'react';
import type { PdfTone } from '../colors';
import { pdfStyles } from '../styles';

/** Section heading above a group of cards */
export function PdfSectionTitle({ tone, children }: { tone: PdfTone; children: ReactNode }) {
  return <Text style={[pdfStyles.h2, { color: tone.text, marginBottom: 8 }]}>{children}</Text>;
}

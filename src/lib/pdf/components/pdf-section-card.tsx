import { View, Text } from '@react-pdf/renderer';
import type { ReactNode } from 'react';
import type { PdfTone } from '../colors';
import { pdfStyles } from '../styles';
import { PdfCard } from './pdf-card';

interface PdfSectionCardProps {
  title: string;
  tone?: PdfTone;
  children: ReactNode;
}

export function PdfSectionCard({ title, tone, children }: PdfSectionCardProps) {
  return (
    <PdfCard tone={tone} wrap={false}>
      <Text style={[pdfStyles.h3, tone ? { color: tone.text } : {}]}>{title}</Text>
      <View style={{ marginTop: 4 }}>{children}</View>
    </PdfCard>
  );
}

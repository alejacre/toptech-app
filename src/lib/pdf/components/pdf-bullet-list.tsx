import { View, Text } from '@react-pdf/renderer';
import { PDF_BASE_COLORS } from '../colors';
import { pdfStyles } from '../styles';

interface PdfBulletListProps {
  items: string[];
  bulletColor?: string;
}

export function PdfBulletList({ items, bulletColor = PDF_BASE_COLORS.muted }: PdfBulletListProps) {
  return (
    <View>
      {items.map((item, i) => (
        <View key={i} style={[pdfStyles.row, { marginBottom: 4, alignItems: 'flex-start' }]}>
          <Text style={{ color: bulletColor, marginRight: 6, fontSize: 10 }}>•</Text>
          <Text style={[pdfStyles.body, { flex: 1 }]}>{item}</Text>
        </View>
      ))}
    </View>
  );
}

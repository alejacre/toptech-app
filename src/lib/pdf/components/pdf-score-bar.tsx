import { View, Text } from '@react-pdf/renderer';
import { pdfStyles } from '../styles';
import { getScoreColor, PDF_BASE_COLORS } from '../colors';

interface PdfScoreBarProps {
  label: string;
  score: number;
  maxScore?: number;
}

export function PdfScoreBar({ label, score, maxScore = 100 }: PdfScoreBarProps) {
  const percentage = Math.min((score / maxScore) * 100, 100);
  const color = getScoreColor(score);

  return (
    <View style={{ marginBottom: 8 }}>
      <View style={[pdfStyles.row, { justifyContent: 'space-between', marginBottom: 3 }]}>
        <Text style={{ fontSize: 9 }}>{label}</Text>
        <Text style={{ fontSize: 9, fontWeight: 700, color }}>{score}</Text>
      </View>
      <View
        style={{
          height: 6,
          borderRadius: 3,
          backgroundColor: PDF_BASE_COLORS.border,
          overflow: 'hidden',
        }}
      >
        <View
          style={{
            height: 6,
            borderRadius: 3,
            backgroundColor: color,
            width: `${percentage}%`,
          }}
        />
      </View>
    </View>
  );
}

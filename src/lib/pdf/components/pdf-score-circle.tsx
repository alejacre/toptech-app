import { View, Text, Svg, Circle, Path } from '@react-pdf/renderer';
import { getScoreColor, PDF_BASE_COLORS } from '../colors';

interface PdfScoreCircleProps {
  score: number;
  size?: number;
  label?: string;
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number): string {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArcFlag = endAngle - startAngle <= 180 ? '0' : '1';
  return `M ${start.x} ${start.y} A ${r} ${r} 0 ${largeArcFlag} 0 ${end.x} ${end.y}`;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const angleRad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(angleRad),
    y: cy + r * Math.sin(angleRad),
  };
}

export function PdfScoreCircle({ score, size = 64, label }: PdfScoreCircleProps) {
  const strokeWidth = size > 50 ? 6 : 4;
  const radius = (size - strokeWidth) / 2;
  const color = getScoreColor(score);
  const center = size / 2;

  const clampedScore = Math.min(Math.max(score, 0), 100);
  const angle = (clampedScore / 100) * 359.99;

  return (
    <View style={{ alignItems: 'center' }}>
      <View style={{ width: size, height: size, position: 'relative' }}>
        <Svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
          <Circle
            cx={center}
            cy={center}
            r={radius}
            stroke={PDF_BASE_COLORS.border}
            strokeWidth={strokeWidth}
            fill="none"
          />
          {clampedScore > 0 && (
            <Path
              d={describeArc(center, center, radius, 0, angle)}
              stroke={color}
              strokeWidth={strokeWidth}
              fill="none"
              strokeLinecap="round"
            />
          )}
        </Svg>
        <View
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            justifyContent: 'center',
            alignItems: 'center',
          }}
        >
          <Text
            style={{
              fontWeight: 800,
              fontSize: size > 50 ? 18 : 11,
              color,
            }}
          >
            {score}
          </Text>
        </View>
      </View>
      {label && (
        <Text style={{ fontSize: 8, color: PDF_BASE_COLORS.muted, marginTop: 3, textAlign: 'center' }}>{label}</Text>
      )}
    </View>
  );
}

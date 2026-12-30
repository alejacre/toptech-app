import { View, Text, Image } from '@react-pdf/renderer';
import { pdfStyles } from '../styles';
import { PDF_BASE_COLORS, PDF_FEATURE_COLORS } from '../colors';
import type { FeatureKey } from '@/lib/constants/design-tokens';
import { getIntlLocale } from '@/lib/utils/locale';
import { PDF_LOGO_PATH } from '../server-assets';

const FEATURE_LABELS: Record<FeatureKey, string> = {
  cv: 'CV Roast',
  salary: 'Salary Radar',
  linkedin: 'Brand Boost',
  interview: 'Mock Interview',
  coverLetter: 'Cover Letter',
  resume: 'Mi CV',
  selfMap: 'Self Mapping',
  jobTracker: 'Job Tracker',
  profile: 'Profile',
  resources: 'Resources',
};

/** "Mi CV" is the product name of the resume tool and is translated, unlike the English tool brands. */
const RESUME_LABEL: Record<string, string> = { es: 'Mi CV', en: 'My CV', fr: 'Mon CV', it: 'Il mio CV' };

interface PdfHeaderProps {
  featureKey: FeatureKey;
  subtitle?: string;
  locale?: string;
}

export function PdfHeader({ featureKey, subtitle, locale = 'es' }: PdfHeaderProps) {
  const label = featureKey === 'resume' ? (RESUME_LABEL[locale] ?? RESUME_LABEL.es) : FEATURE_LABELS[featureKey];
  const tone = PDF_FEATURE_COLORS[featureKey];
  const date = new Date().toLocaleDateString(getIntlLocale(locale), {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  return (
    <View
      style={{ marginBottom: 16, borderBottomWidth: 1, borderBottomColor: PDF_BASE_COLORS.border, paddingBottom: 10 }}
    >
      {/* Logo + date row */}
      <View style={[pdfStyles.row, { justifyContent: 'space-between', marginBottom: 8 }]}>
        {/* eslint-disable-next-line jsx-a11y/alt-text -- React PDF images do not support alt text; this logo is decorative. */}
        <Image src={PDF_LOGO_PATH} style={{ width: 22, height: 22 }} />
        <Text style={pdfStyles.muted}>{date}</Text>
      </View>

      {/* Feature badge + subtitle */}
      <View style={[pdfStyles.row, { gap: 10 }]}>
        <View
          style={{
            paddingHorizontal: 10,
            paddingVertical: 4,
            borderRadius: 4,
            backgroundColor: tone.tint,
            borderWidth: 1,
            borderColor: tone.border,
          }}
        >
          <Text style={{ color: tone.text, fontSize: 9, fontWeight: 700, letterSpacing: 1 }}>
            {label.toUpperCase()}
          </Text>
        </View>
        {subtitle && <Text style={{ fontSize: 10, color: PDF_BASE_COLORS.muted }}>{subtitle}</Text>}
      </View>
    </View>
  );
}

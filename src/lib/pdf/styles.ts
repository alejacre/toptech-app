import { StyleSheet, type Styles } from '@react-pdf/renderer';
import { PDF_BASE_COLORS } from './colors';

// Aspekta ships 400/700/800 and no italics. Helvetica (a built-in PDF font) only
// supplies the few glyphs Aspekta lacks, such as the bullet and « ».
const PDF_FONT_FAMILY = ['Aspekta', 'Helvetica'];

export type PdfStyle = Styles[string];

export const pdfStyles = StyleSheet.create({
  page: {
    backgroundColor: PDF_BASE_COLORS.background,
    paddingTop: 32,
    paddingBottom: 45,
    paddingHorizontal: 32,
    fontFamily: PDF_FONT_FAMILY,
    fontWeight: 400,
    fontSize: 9,
    color: PDF_BASE_COLORS.foreground,
  },
  h2: {
    fontSize: 12,
    fontWeight: 700,
    marginBottom: 5,
  },
  h3: {
    fontSize: 10,
    fontWeight: 700,
    marginBottom: 3,
  },
  body: {
    fontSize: 9,
    lineHeight: 1.4,
    color: PDF_BASE_COLORS.foreground,
  },
  muted: {
    fontSize: 8,
    color: PDF_BASE_COLORS.muted,
  },
  card: {
    backgroundColor: PDF_BASE_COLORS.card,
    borderRadius: 5,
    padding: 10,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: PDF_BASE_COLORS.border,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  spacer: {
    height: 8,
  },
  spacerSm: {
    height: 4,
  },
  badge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 8,
    fontSize: 8,
    fontWeight: 700,
  },
  /** Centred score/figure card at the top of a report */
  overviewCard: {
    alignItems: 'center',
    paddingVertical: 14,
  },
  /** Label above a value or list inside a card */
  label: {
    marginBottom: 2,
  },
});

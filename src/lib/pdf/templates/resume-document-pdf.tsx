import { Document, Page, View, Text } from '@react-pdf/renderer';
import { PDF_BASE_COLORS } from '../colors';
import type { PdfLocale, ResumeDocumentPdfResult } from '../types';
import { resumeDocumentBlocks } from '@/lib/resume/document-blocks';
import type { ResumeCareerLevel, ResumeTemplate } from '../../../../convex/lib/resumeDocumentValidators';

/**
 * ATS-ready CV from `resumeDocumentBlocks`: one column, real text, no colour
 * blocks, badges or icons. Sections flow across pages (no
 * `wrap={false}`); `minPresenceAhead` keeps a heading with its first lines.
 * Deliberately not branded: this is the user's document, not a report.
 */

interface ResumeDocumentPdfProps {
  result: ResumeDocumentPdfResult;
  title?: string;
  locale?: PdfLocale;
  /** Classic: ink-only headings. Modern: larger name and accent-text headings. Same text either way. */
  template?: ResumeTemplate;
  /** Orders the sections like the editor (students lead with education). */
  careerLevel?: ResumeCareerLevel;
}

const ink = PDF_BASE_COLORS.foreground;
const muted = '#4A4441';

/** Montserrat's latin subset first; react-pdf falls back per glyph to latin-ext (see `registerPdfFonts`). */
const RESUME_DOCUMENT_HEADING_FONT_FAMILY = ['Montserrat', 'MontserratLatinExt'];
/** Open Sauce Sans covers most of Latin Extended-A; the latin-ext Montserrat draws what it lacks (đ, ħ, ŋ). */
const RESUME_DOCUMENT_BODY_FONT_FAMILY = ['OpenSauceSans', 'MontserratLatinExt'];

const styles = {
  page: {
    backgroundColor: '#FFFFFF',
    paddingTop: 40,
    paddingBottom: 40,
    paddingHorizontal: 44,
    fontFamily: RESUME_DOCUMENT_BODY_FONT_FAMILY,
    fontSize: 10,
    color: ink,
  },
  name: { fontFamily: RESUME_DOCUMENT_HEADING_FONT_FAMILY, fontSize: 20, fontWeight: 700, marginBottom: 2 },
  headline: { fontSize: 11, color: muted, marginBottom: 4 },
  contact: { fontSize: 9, color: muted, marginBottom: 14 },
  heading: {
    fontFamily: RESUME_DOCUMENT_HEADING_FONT_FAMILY,
    fontSize: 11,
    fontWeight: 700,
    textTransform: 'uppercase' as const,
    letterSpacing: 0.6,
    marginTop: 12,
    marginBottom: 6,
    paddingBottom: 3,
    borderBottomWidth: 1,
    borderBottomColor: '#BDB7B3',
  },
  body: { fontSize: 10, lineHeight: 1.45 },
  entry: { marginBottom: 8 },
  entryHead: {
    flexDirection: 'row' as const,
    justifyContent: 'space-between' as const,
    alignItems: 'baseline' as const,
  },
  entryTitle: { fontFamily: RESUME_DOCUMENT_HEADING_FONT_FAMILY, fontSize: 10.5, fontWeight: 600 },
  entryMeta: { fontSize: 9, color: muted },
  bulletRow: { flexDirection: 'row' as const, marginTop: 2, paddingLeft: 2 },
  bulletDot: { width: 10, fontSize: 10, lineHeight: 1.45 },
  bulletText: { flex: 1, fontSize: 10, lineHeight: 1.45 },
};

/** Modern keeps one column and real text; only the type scale and the heading ink change. */
const modernStyles = {
  name: { ...styles.name, fontSize: 26, marginBottom: 4 },
  headline: { ...styles.headline, color: PDF_BASE_COLORS.accentText, fontSize: 12 },
  heading: {
    ...styles.heading,
    color: PDF_BASE_COLORS.accentText,
    borderBottomWidth: 1.5,
    borderBottomColor: PDF_BASE_COLORS.accent,
  },
};

function Heading({ children, modern }: { children: string; modern: boolean }) {
  return (
    <Text style={modern ? modernStyles.heading : styles.heading} minPresenceAhead={40}>
      {children}
    </Text>
  );
}

function BulletList({ items }: { items: string[] }) {
  return items.map((item, i) => (
    <View key={i} style={styles.bulletRow}>
      <Text style={styles.bulletDot}>•</Text>
      <Text style={styles.bulletText}>{item}</Text>
    </View>
  ));
}

export function ResumeDocumentPdf({
  result,
  title,
  locale = 'es',
  template = 'classic',
  careerLevel,
}: ResumeDocumentPdfProps) {
  const { header, blocks } = resumeDocumentBlocks(result, locale, careerLevel);
  const modern = template === 'modern';

  return (
    <Document title={title ?? header.name ?? 'CV'} author={header.name} language={locale}>
      <Page size="A4" style={styles.page}>
        {/* Header: plain text so parsers read every contact field */}
        {header.name && <Text style={modern ? modernStyles.name : styles.name}>{header.name}</Text>}
        {header.headline && <Text style={modern ? modernStyles.headline : styles.headline}>{header.headline}</Text>}
        {header.contact.length > 0 && <Text style={styles.contact}>{header.contact.join('  ·  ')}</Text>}
        {blocks.map((block, i) => (
          <View key={i}>
            <Heading modern={modern}>{block.heading}</Heading>
            {block.kind === 'paragraph' && <Text style={styles.body}>{block.text}</Text>}
            {block.kind === 'inline' && <Text style={styles.body}>{block.items.join(' · ')}</Text>}
            {block.kind === 'bullets' && <BulletList items={block.items} />}
            {block.kind === 'entries' &&
              block.entries.map((entry, j) => (
                <View key={j} style={styles.entry}>
                  <View style={styles.entryHead} minPresenceAhead={24}>
                    <Text style={styles.entryTitle}>{entry.title}</Text>
                    <Text style={styles.entryMeta}>{entry.dates}</Text>
                  </View>
                  {entry.place && <Text style={styles.entryMeta}>{entry.place}</Text>}
                  <BulletList items={entry.bullets} />
                </View>
              ))}
          </View>
        ))}
      </Page>
    </Document>
  );
}

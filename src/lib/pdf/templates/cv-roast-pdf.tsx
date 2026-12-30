import { Document, Page, View, Text } from '@react-pdf/renderer';
import { pdfStyles } from '../styles';
import { PDF_FEATURE_COLORS, PDF_SCORE_COLORS, PDF_TONES } from '../colors';
import { PdfHeader } from '../components/pdf-header';
import { PdfFooter } from '../components/pdf-footer';
import { PdfScoreCircle } from '../components/pdf-score-circle';
import { PdfSectionCard } from '../components/pdf-section-card';
import { PdfBulletList } from '../components/pdf-bullet-list';
import { PdfScoreBar } from '../components/pdf-score-bar';
import { PdfKeywordBadges } from '../components/pdf-keyword-badges';
import { PdfBadge } from '../components/pdf-badge';
import { PdfCard } from '../components/pdf-card';
import { PdfLabeled } from '../components/pdf-labeled';
import { PdfSectionTitle } from '../components/pdf-section-title';
import type { CvRoastPdfResult, PdfLocale } from '../types';

interface CvRoastPdfProps {
  result: CvRoastPdfResult;
  targetRole?: string;
  locale?: PdfLocale;
}

type QuickWinImpact = CvRoastPdfResult['quickWins'][number]['impact'];

export interface CvRoastPdfCopy {
  methodology: string;
  atsCompatibility: string;
  firstImpression: string;
  contentAchievements: string;
  professionalism: string;
  atsScore: string;
  keywordsFound: string;
  keywordsMissing: string;
  formatIssues: string;
  sectionAnalysis: string;
  suggestion: string;
  quickWins: string;
  impact: Record<QuickWinImpact, string>;
  hardTruths: string;
  recruiterPerspective: string;
}

export const CV_ROAST_PDF_COPY: Record<PdfLocale, CvRoastPdfCopy> = {
  es: {
    methodology: 'Metodología',
    atsCompatibility: 'Compatibilidad ATS',
    firstImpression: 'Primera impresión',
    contentAchievements: 'Contenido y logros',
    professionalism: 'Profesionalismo',
    atsScore: 'ATS Score',
    keywordsFound: 'Keywords encontradas:',
    keywordsMissing: 'Keywords faltantes:',
    formatIssues: 'Problemas de formato:',
    sectionAnalysis: 'Análisis por sección',
    suggestion: 'Sugerencia:',
    quickWins: 'Quick Wins',
    impact: { critical: 'CRÍTICO', high: 'ALTO', medium: 'MEDIO' },
    hardTruths: 'Hard Truths',
    recruiterPerspective: 'Perspectiva del Recruiter',
  },
  en: {
    methodology: 'Methodology',
    atsCompatibility: 'ATS compatibility',
    firstImpression: 'First impression',
    contentAchievements: 'Content and achievements',
    professionalism: 'Professionalism',
    atsScore: 'ATS Score',
    keywordsFound: 'Keywords found:',
    keywordsMissing: 'Keywords missing:',
    formatIssues: 'Format issues:',
    sectionAnalysis: 'Section-by-section analysis',
    suggestion: 'Suggestion:',
    quickWins: 'Quick Wins',
    impact: { critical: 'CRITICAL', high: 'HIGH', medium: 'MEDIUM' },
    hardTruths: 'Hard Truths',
    recruiterPerspective: "Recruiter's perspective",
  },
  fr: {
    methodology: 'Méthodologie',
    atsCompatibility: 'Compatibilité ATS',
    firstImpression: 'Première impression',
    contentAchievements: 'Contenu et réalisations',
    professionalism: 'Professionnalisme',
    atsScore: 'Score ATS',
    keywordsFound: 'Mots-clés trouvés :',
    keywordsMissing: 'Mots-clés manquants :',
    formatIssues: 'Problèmes de format :',
    sectionAnalysis: 'Analyse par section',
    suggestion: 'Suggestion :',
    quickWins: 'Quick Wins',
    impact: { critical: 'CRITIQUE', high: 'ÉLEVÉ', medium: 'MOYEN' },
    hardTruths: 'Vérités difficiles',
    recruiterPerspective: 'Point de vue du recruteur',
  },
  it: {
    methodology: 'Metodologia',
    atsCompatibility: 'Compatibilità ATS',
    firstImpression: 'Prima impressione',
    contentAchievements: 'Contenuti e risultati',
    professionalism: 'Professionalità',
    atsScore: 'Punteggio ATS',
    keywordsFound: 'Parole chiave trovate:',
    keywordsMissing: 'Parole chiave mancanti:',
    formatIssues: 'Problemi di formato:',
    sectionAnalysis: 'Analisi per sezione',
    suggestion: 'Suggerimento:',
    quickWins: 'Quick Wins',
    impact: { critical: 'CRITICO', high: 'ALTO', medium: 'MEDIO' },
    hardTruths: 'Verità scomode',
    recruiterPerspective: 'Prospettiva del recruiter',
  },
};

export function CvRoastPdf({ result, targetRole, locale = 'es' }: CvRoastPdfProps) {
  const tone = PDF_FEATURE_COLORS.cv;
  const copy = CV_ROAST_PDF_COPY[locale] ?? CV_ROAST_PDF_COPY.es;

  return (
    <Document language={locale}>
      <Page size="A4" style={pdfStyles.page}>
        <PdfHeader featureKey="cv" subtitle={targetRole} locale={locale} />

        {/* Score overview */}
        <PdfCard style={pdfStyles.overviewCard}>
          <PdfScoreCircle score={result.overallScore} size={64} />
          <View style={pdfStyles.spacerSm} />
          <Text style={[pdfStyles.h2, { textAlign: 'center' }]}>{result.sixSecondVerdict}</Text>
        </PdfCard>

        {/* Methodology scores */}
        {result.methodologyScores && (
          <>
            <PdfSectionTitle tone={tone}>{copy.methodology}</PdfSectionTitle>
            <PdfCard tone={tone}>
              <PdfScoreBar label={copy.atsCompatibility} score={result.methodologyScores.atsCompatibility} />
              <PdfScoreBar label={copy.firstImpression} score={result.methodologyScores.firstImpression} />
              <PdfScoreBar label={copy.contentAchievements} score={result.methodologyScores.contentAchievements} />
              <PdfScoreBar label={copy.professionalism} score={result.methodologyScores.professionalism} />
            </PdfCard>
          </>
        )}

        {/* ATS Section */}
        <PdfSectionTitle tone={tone}>
          {copy.atsScore}: {result.atsScore.score}/100
        </PdfSectionTitle>
        <PdfCard tone={tone} wrap={false}>
          <PdfScoreBar label={copy.atsCompatibility} score={result.atsScore.score} />
          {result.atsScore.keywordsFound.length > 0 && (
            <PdfLabeled label={copy.keywordsFound} style={{ marginTop: 6 }}>
              <PdfKeywordBadges items={result.atsScore.keywordsFound} variant="found" />
            </PdfLabeled>
          )}
          {result.atsScore.keywordsMissing.length > 0 && (
            <PdfLabeled label={copy.keywordsMissing} style={{ marginTop: 6 }}>
              <PdfKeywordBadges items={result.atsScore.keywordsMissing} variant="missing" />
            </PdfLabeled>
          )}
          {result.atsScore.formatIssues.length > 0 && (
            <PdfLabeled label={copy.formatIssues} style={{ marginTop: 6 }}>
              <PdfBulletList items={result.atsScore.formatIssues} bulletColor={PDF_SCORE_COLORS.danger} />
            </PdfLabeled>
          )}
        </PdfCard>

        {/* Sections analysis */}
        <PdfSectionTitle tone={tone}>{copy.sectionAnalysis}</PdfSectionTitle>
        {result.sections.map((section, i) => (
          <PdfCard key={i} tone={tone} wrap={false}>
            <Text style={[pdfStyles.h3, { marginBottom: 2 }]}>
              {section.name} — {section.score}/100
            </Text>
            <Text style={pdfStyles.body}>{section.verdict}</Text>
            {section.rewrite && (
              <PdfLabeled label={copy.suggestion} style={{ marginTop: 4 }}>
                <Text style={pdfStyles.body}>{section.rewrite}</Text>
              </PdfLabeled>
            )}
          </PdfCard>
        ))}

        {/* Quick Wins */}
        <PdfSectionTitle tone={tone}>{copy.quickWins}</PdfSectionTitle>
        {result.quickWins.map((qw, i) => (
          <PdfCard key={i} tone={tone} wrap={false}>
            <View style={[pdfStyles.row, { gap: 6, marginBottom: 3 }]}>
              <PdfBadge tone={qw.impact === 'critical' ? PDF_TONES.danger : PDF_TONES.warning}>
                {copy.impact[qw.impact]}
              </PdfBadge>
              {qw.title && <Text style={[pdfStyles.h3, { marginBottom: 0 }]}>{qw.title}</Text>}
            </View>
            <Text style={pdfStyles.body}>{qw.action}</Text>
            {qw.before && (
              <View style={{ marginTop: 3 }}>
                <Text style={[pdfStyles.muted, { textDecoration: 'line-through' }]}>{qw.before}</Text>
                <Text style={[pdfStyles.body, { color: PDF_SCORE_COLORS.success, marginTop: 2 }]}>{qw.after}</Text>
              </View>
            )}
          </PdfCard>
        ))}

        {/* Hard Truths */}
        <PdfSectionCard title={copy.hardTruths} tone={PDF_TONES.danger}>
          <PdfBulletList items={result.hardTruths} bulletColor={PDF_SCORE_COLORS.danger} />
        </PdfSectionCard>

        {/* Recruiter Perspective */}
        <PdfSectionCard title={copy.recruiterPerspective} tone={tone}>
          <Text style={pdfStyles.body}>&ldquo;{result.recruiterPerspective}&rdquo;</Text>
        </PdfSectionCard>

        <PdfFooter locale={locale} />
      </Page>
    </Document>
  );
}

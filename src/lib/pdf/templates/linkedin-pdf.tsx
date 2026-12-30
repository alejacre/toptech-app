import { Document, Page, View, Text } from '@react-pdf/renderer';
import { pdfStyles } from '../styles';
import { PDF_FEATURE_COLORS, PDF_SCORE_COLORS } from '../colors';
import { PdfHeader } from '../components/pdf-header';
import { PdfFooter } from '../components/pdf-footer';
import { PdfScoreCircle } from '../components/pdf-score-circle';
import { PdfSectionCard } from '../components/pdf-section-card';
import { PdfBulletList } from '../components/pdf-bullet-list';
import { PdfScoreBar } from '../components/pdf-score-bar';
import { PdfKeywordBadges } from '../components/pdf-keyword-badges';
import { PdfCard } from '../components/pdf-card';
import { PdfLabeled } from '../components/pdf-labeled';
import { PdfSectionTitle } from '../components/pdf-section-title';
import type { BrandBoostPdfResult, PdfLocale } from '../types';
import { linkedInHeadlineParts, type LinkedInHeadlineFocus } from '@/lib/ai/utils/linkedin-headline';

interface LinkedInPdfProps {
  result: BrandBoostPdfResult;
  locale?: PdfLocale;
}

type Benchmarks = NonNullable<BrandBoostPdfResult['benchmarks']>;
type HeadlineFocus = LinkedInHeadlineFocus;

export interface LinkedInPdfCopy {
  firstImpression: string;
  recruiterAppeal: string;
  keywords: string;
  visualAnalysis: string;
  banner: string;
  profilePhoto: string;
  keywordsFound: string;
  keywordsMissing: string;
  sectionAnalysis: string;
  good: string;
  improve: string;
  suggestions: string;
  benchmarks: string;
  vsIndustry: string;
  vsTopPerformers: string;
  industryLevel: Record<Benchmarks['vsIndustryAverage'], string>;
  topPerformersLevel: Record<Benchmarks['vsTopPerformers'], string>;
  strengths: string;
  gaps: string;
  rewrites: string;
  headlines: string;
  focus: string;
  focusLabel: Record<HeadlineFocus, string>;
  about: string;
  quickWins: string;
  networking: string;
}

export const LINKEDIN_PDF_COPY: Record<PdfLocale, LinkedInPdfCopy> = {
  es: {
    firstImpression: 'Primera impresión',
    recruiterAppeal: 'Atractivo para recruiters',
    keywords: 'Keywords',
    visualAnalysis: 'Análisis visual',
    banner: 'Banner',
    profilePhoto: 'Foto de perfil',
    keywordsFound: 'Encontradas:',
    keywordsMissing: 'Faltantes:',
    sectionAnalysis: 'Análisis por sección',
    good: 'Bien:',
    improve: 'Mejorar:',
    suggestions: 'Sugerencias:',
    benchmarks: 'Benchmarks',
    vsIndustry: 'vs. Industria',
    vsTopPerformers: 'vs. Top performers',
    industryLevel: { below: 'Por debajo', average: 'En la media', above: 'Por encima', top: 'Top' },
    topPerformersLevel: { far: 'Lejos', gaps: 'Con brechas', competitive: 'Competitivo', top: 'Top' },
    strengths: 'Fortalezas:',
    gaps: 'Gaps:',
    rewrites: 'Rewrites sugeridos',
    headlines: 'Headlines',
    focus: 'Enfoque:',
    focusLabel: { search: 'búsqueda', authority: 'autoridad', engagement: 'engagement' },
    about: 'About',
    quickWins: 'Quick Wins',
    networking: 'Networking',
  },
  en: {
    firstImpression: 'First impression',
    recruiterAppeal: 'Recruiter appeal',
    keywords: 'Keywords',
    visualAnalysis: 'Visual analysis',
    banner: 'Banner',
    profilePhoto: 'Profile photo',
    keywordsFound: 'Found:',
    keywordsMissing: 'Missing:',
    sectionAnalysis: 'Section-by-section analysis',
    good: 'Good:',
    improve: 'Improve:',
    suggestions: 'Suggestions:',
    benchmarks: 'Benchmarks',
    vsIndustry: 'vs. industry',
    vsTopPerformers: 'vs. top performers',
    industryLevel: { below: 'Below', average: 'Average', above: 'Above', top: 'Top' },
    topPerformersLevel: { far: 'Far', gaps: 'Gaps', competitive: 'Competitive', top: 'Top' },
    strengths: 'Strengths:',
    gaps: 'Gaps:',
    rewrites: 'Suggested rewrites',
    headlines: 'Headlines',
    focus: 'Focus:',
    focusLabel: { search: 'search', authority: 'authority', engagement: 'engagement' },
    about: 'About',
    quickWins: 'Quick Wins',
    networking: 'Networking',
  },
  fr: {
    firstImpression: 'Première impression',
    recruiterAppeal: 'Attrait pour les recruteurs',
    keywords: 'Mots-clés',
    visualAnalysis: 'Analyse visuelle',
    banner: 'Bannière',
    profilePhoto: 'Photo de profil',
    keywordsFound: 'Trouvés :',
    keywordsMissing: 'Manquants :',
    sectionAnalysis: 'Analyse par section',
    good: 'Points forts :',
    improve: 'À améliorer :',
    suggestions: 'Suggestions :',
    benchmarks: 'Comparatifs',
    vsIndustry: 'vs. secteur',
    vsTopPerformers: 'vs. meilleurs profils',
    industryLevel: { below: 'En dessous', average: 'Dans la moyenne', above: 'Au-dessus', top: 'Top' },
    topPerformersLevel: { far: 'Loin', gaps: 'Avec des écarts', competitive: 'Compétitif', top: 'Top' },
    strengths: 'Forces :',
    gaps: 'Écarts :',
    rewrites: 'Réécritures suggérées',
    headlines: 'Titres',
    focus: 'Objectif :',
    focusLabel: { search: 'recherche', authority: 'autorité', engagement: 'engagement' },
    about: 'À propos',
    quickWins: 'Quick Wins',
    networking: 'Réseautage',
  },
  it: {
    firstImpression: 'Prima impressione',
    recruiterAppeal: 'Attrattiva per i recruiter',
    keywords: 'Parole chiave',
    visualAnalysis: 'Analisi visiva',
    banner: 'Banner',
    profilePhoto: 'Foto profilo',
    keywordsFound: 'Trovate:',
    keywordsMissing: 'Mancanti:',
    sectionAnalysis: 'Analisi per sezione',
    good: 'Bene:',
    improve: 'Da migliorare:',
    suggestions: 'Suggerimenti:',
    benchmarks: 'Benchmark',
    vsIndustry: 'vs. settore',
    vsTopPerformers: 'vs. top performer',
    industryLevel: { below: 'Sotto la media', average: 'Nella media', above: 'Sopra la media', top: 'Top' },
    topPerformersLevel: { far: 'Lontano', gaps: 'Con lacune', competitive: 'Competitivo', top: 'Top' },
    strengths: 'Punti di forza:',
    gaps: 'Lacune:',
    rewrites: 'Riscritture suggerite',
    headlines: 'Titoli',
    focus: 'Obiettivo:',
    focusLabel: { search: 'ricerca', authority: 'autorevolezza', engagement: 'engagement' },
    about: 'Informazioni',
    quickWins: 'Quick Wins',
    networking: 'Networking',
  },
};

export function LinkedInPdf({ result, locale = 'es' }: LinkedInPdfProps) {
  const tone = PDF_FEATURE_COLORS.linkedin;
  const copy = LINKEDIN_PDF_COPY[locale] ?? LINKEDIN_PDF_COPY.es;

  return (
    <Document language={locale}>
      <Page size="A4" style={pdfStyles.page}>
        <PdfHeader featureKey="linkedin" locale={locale} />

        {/* Score overview */}
        <PdfCard style={pdfStyles.overviewCard}>
          <PdfScoreCircle score={result.overallScore} size={64} />
          <View style={pdfStyles.spacerSm} />
          <Text style={[pdfStyles.h2, { textAlign: 'center' }]}>{result.sevenSecondVerdict}</Text>
          <View style={pdfStyles.spacer} />
          <View style={{ width: '100%', maxWidth: 240 }}>
            <PdfScoreBar label={copy.firstImpression} score={result.subscores.firstImpression} />
            <PdfScoreBar label={copy.recruiterAppeal} score={result.subscores.recruiterAppeal} />
            <PdfScoreBar label={copy.keywords} score={result.subscores.keywordOptimization} />
          </View>
        </PdfCard>

        {/* Visual analysis */}
        {result.visualAnalysis && (
          <>
            <PdfSectionTitle tone={tone}>{copy.visualAnalysis}</PdfSectionTitle>
            <PdfCard tone={tone} wrap={false}>
              <PdfScoreBar label={copy.banner} score={result.visualAnalysis.bannerScore} />
              <Text style={pdfStyles.body}>{result.visualAnalysis.bannerFeedback}</Text>
              <View style={pdfStyles.spacerSm} />
              <PdfScoreBar label={copy.profilePhoto} score={result.visualAnalysis.photoScore} />
              <Text style={pdfStyles.body}>{result.visualAnalysis.photoFeedback}</Text>
              <View style={pdfStyles.spacerSm} />
              <Text style={pdfStyles.muted}>{result.visualAnalysis.visualTip}</Text>
            </PdfCard>
          </>
        )}

        {/* Keyword analysis */}
        <PdfSectionTitle tone={tone}>{copy.keywords}</PdfSectionTitle>
        <PdfCard tone={tone} wrap={false}>
          {result.keywordAnalysis.found.length > 0 && (
            <PdfLabeled label={copy.keywordsFound} style={{ marginBottom: 5 }}>
              <PdfKeywordBadges items={result.keywordAnalysis.found} variant="found" />
            </PdfLabeled>
          )}
          {result.keywordAnalysis.missing.length > 0 && (
            <PdfLabeled label={copy.keywordsMissing} style={{ marginBottom: 5 }}>
              <PdfKeywordBadges items={result.keywordAnalysis.missing} variant="missing" />
            </PdfLabeled>
          )}
          <Text style={pdfStyles.muted}>{result.keywordAnalysis.tip}</Text>
        </PdfCard>

        {/* Sections analysis */}
        <PdfSectionTitle tone={tone}>{copy.sectionAnalysis}</PdfSectionTitle>
        {result.sections.map((section, i) => (
          <PdfCard key={i} tone={tone} wrap={false}>
            <Text style={[pdfStyles.h3, { marginBottom: 2 }]}>
              {section.name} — {section.score}/100
            </Text>
            {section.goods.length > 0 && (
              <PdfLabeled label={copy.good} style={{ marginBottom: 4 }}>
                <PdfBulletList items={section.goods} bulletColor={PDF_SCORE_COLORS.success} />
              </PdfLabeled>
            )}
            {section.issues.length > 0 && (
              <PdfLabeled label={copy.improve} style={{ marginBottom: 4 }}>
                <PdfBulletList items={section.issues} bulletColor={PDF_SCORE_COLORS.warning} />
              </PdfLabeled>
            )}
            {section.suggestions.length > 0 && (
              <PdfLabeled label={copy.suggestions}>
                <PdfBulletList items={section.suggestions} bulletColor={tone.fill} />
              </PdfLabeled>
            )}
          </PdfCard>
        ))}

        {/* Benchmarks */}
        {result.benchmarks && (
          <PdfSectionCard title={copy.benchmarks} tone={tone}>
            <View style={[pdfStyles.row, { gap: 20, marginBottom: 6 }]}>
              <View>
                <Text style={pdfStyles.muted}>{copy.vsIndustry}</Text>
                <Text style={[pdfStyles.h3, { marginBottom: 0 }]}>
                  {copy.industryLevel[result.benchmarks.vsIndustryAverage]}
                </Text>
              </View>
              <View>
                <Text style={pdfStyles.muted}>{copy.vsTopPerformers}</Text>
                <Text style={[pdfStyles.h3, { marginBottom: 0 }]}>
                  {copy.topPerformersLevel[result.benchmarks.vsTopPerformers]}
                </Text>
              </View>
            </View>
            {result.benchmarks.strengths.length > 0 && (
              <PdfLabeled label={copy.strengths} style={{ marginBottom: 4 }}>
                <PdfBulletList items={result.benchmarks.strengths} bulletColor={PDF_SCORE_COLORS.success} />
              </PdfLabeled>
            )}
            {result.benchmarks.gaps.length > 0 && (
              <PdfLabeled label={copy.gaps}>
                <PdfBulletList items={result.benchmarks.gaps} bulletColor={PDF_SCORE_COLORS.warning} />
              </PdfLabeled>
            )}
          </PdfSectionCard>
        )}

        {/* Rewrites */}
        {result.rewrites && (
          <>
            <PdfSectionTitle tone={tone}>{copy.rewrites}</PdfSectionTitle>
            {result.rewrites.headlines.length > 0 && (
              <PdfCard tone={tone} wrap={false}>
                <Text style={[pdfStyles.h3, { marginBottom: 3 }]}>{copy.headlines}</Text>
                {result.rewrites.headlines.map(linkedInHeadlineParts).map((h, i) => (
                  <View key={i} style={{ marginBottom: 3 }}>
                    <Text style={pdfStyles.body}>{h.text}</Text>
                    {h.focus ? (
                      <Text style={[pdfStyles.muted, { fontSize: 7 }]}>
                        {copy.focus} {copy.focusLabel[h.focus]}
                      </Text>
                    ) : null}
                  </View>
                ))}
              </PdfCard>
            )}
            {result.rewrites.about && (
              <PdfCard tone={tone} wrap={false}>
                <Text style={[pdfStyles.h3, { marginBottom: 3 }]}>{copy.about}</Text>
                <Text style={pdfStyles.body}>{result.rewrites.about}</Text>
              </PdfCard>
            )}
            {result.rewrites.experience.length > 0 &&
              result.rewrites.experience.map((exp, i) => (
                <PdfCard key={i} tone={tone} wrap={false}>
                  <Text style={[pdfStyles.h3, { marginBottom: 2 }]}>
                    {exp.role} @ {exp.company}
                  </Text>
                  <Text style={pdfStyles.body}>{exp.rewrite}</Text>
                </PdfCard>
              ))}
          </>
        )}

        {/* Quick Wins */}
        {result.quickWins.length > 0 && (
          <>
            <PdfSectionTitle tone={tone}>{copy.quickWins}</PdfSectionTitle>
            {result.quickWins.map((qw, i) => (
              <PdfCard key={i} tone={tone} wrap={false}>
                <Text style={pdfStyles.body}>{qw.action}</Text>
                <View style={[pdfStyles.row, { gap: 8, marginTop: 2 }]}>
                  <Text style={pdfStyles.muted}>{qw.time}</Text>
                  <Text style={pdfStyles.muted}>{qw.impact}</Text>
                </View>
              </PdfCard>
            ))}
          </>
        )}

        {/* Networking tips */}
        {result.networkingTips && result.networkingTips.length > 0 && (
          <PdfSectionCard title={copy.networking} tone={tone}>
            <PdfBulletList items={result.networkingTips} bulletColor={tone.fill} />
          </PdfSectionCard>
        )}

        <PdfFooter locale={locale} />
      </Page>
    </Document>
  );
}

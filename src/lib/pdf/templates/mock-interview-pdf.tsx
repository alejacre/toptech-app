import { Document, Page, View, Text } from '@react-pdf/renderer';
import { pdfStyles } from '../styles';
import { PDF_FEATURE_COLORS, PDF_SCORE_COLORS } from '../colors';
import { PdfHeader } from '../components/pdf-header';
import { PdfFooter } from '../components/pdf-footer';
import { PdfScoreCircle } from '../components/pdf-score-circle';
import { PdfSectionCard } from '../components/pdf-section-card';
import { PdfBulletList } from '../components/pdf-bullet-list';
import { PdfScoreBar } from '../components/pdf-score-bar';
import { PdfBadge } from '../components/pdf-badge';
import { PdfCard } from '../components/pdf-card';
import { PdfLabeled } from '../components/pdf-labeled';
import { PdfSectionTitle } from '../components/pdf-section-title';
import type { MockInterviewPdfResult, PdfLocale } from '../types';

interface MockInterviewPdfProps {
  result: MockInterviewPdfResult;
  question?: string;
  company?: string;
  locale?: PdfLocale;
}

export interface MockInterviewPdfCopy {
  breakdown: string;
  content: string;
  structure: string;
  impact: string;
  companyFitShort: string;
  companyFit: string;
  relevance: string;
  depth: string;
  examples: string;
  starMethod: string;
  clarity: string;
  flow: string;
  metrics: string;
  results: string;
  learnings: string;
  alignment: string;
  valuesIdentified: string;
  improvements: string;
  improvedResponse: string;
  actionPlan: string;
  deliveryTips: string;
}

export const MOCK_INTERVIEW_PDF_COPY: Record<PdfLocale, MockInterviewPdfCopy> = {
  es: {
    breakdown: 'Desglose',
    content: 'Contenido',
    structure: 'Estructura',
    impact: 'Impacto',
    companyFitShort: 'Fit con empresa',
    companyFit: 'Fit con la empresa',
    relevance: 'Relevancia:',
    depth: 'Profundidad:',
    examples: 'Ejemplos:',
    starMethod: 'Método STAR:',
    clarity: 'Claridad:',
    flow: 'Flujo:',
    metrics: 'Métricas:',
    results: 'Resultados:',
    learnings: 'Aprendizajes:',
    alignment: 'Alineamiento:',
    valuesIdentified: 'Valores identificados:',
    improvements: 'Mejoras sugeridas',
    improvedResponse: 'Respuesta mejorada',
    actionPlan: 'Plan de acción',
    deliveryTips: 'Tips de delivery',
  },
  en: {
    breakdown: 'Breakdown',
    content: 'Content',
    structure: 'Structure',
    impact: 'Impact',
    companyFitShort: 'Company fit',
    companyFit: 'Company fit',
    relevance: 'Relevance:',
    depth: 'Depth:',
    examples: 'Examples:',
    starMethod: 'STAR method:',
    clarity: 'Clarity:',
    flow: 'Flow:',
    metrics: 'Metrics:',
    results: 'Results:',
    learnings: 'Learnings:',
    alignment: 'Alignment:',
    valuesIdentified: 'Values identified:',
    improvements: 'Suggested improvements',
    improvedResponse: 'Improved answer',
    actionPlan: 'Action plan',
    deliveryTips: 'Delivery tips',
  },
  fr: {
    breakdown: 'Détail',
    content: 'Contenu',
    structure: 'Structure',
    impact: 'Impact',
    companyFitShort: "Adéquation avec l'entreprise",
    companyFit: "Adéquation avec l'entreprise",
    relevance: 'Pertinence :',
    depth: 'Profondeur :',
    examples: 'Exemples :',
    starMethod: 'Méthode STAR :',
    clarity: 'Clarté :',
    flow: 'Fluidité :',
    metrics: 'Indicateurs :',
    results: 'Résultats :',
    learnings: 'Apprentissages :',
    alignment: 'Alignement :',
    valuesIdentified: 'Valeurs identifiées :',
    improvements: 'Améliorations suggérées',
    improvedResponse: 'Réponse améliorée',
    actionPlan: "Plan d'action",
    deliveryTips: 'Conseils de présentation',
  },
  it: {
    breakdown: 'Dettaglio',
    content: 'Contenuto',
    structure: 'Struttura',
    impact: 'Impatto',
    companyFitShort: "Fit con l'azienda",
    companyFit: "Fit con l'azienda",
    relevance: 'Rilevanza:',
    depth: 'Profondità:',
    examples: 'Esempi:',
    starMethod: 'Metodo STAR:',
    clarity: 'Chiarezza:',
    flow: 'Flusso:',
    metrics: 'Metriche:',
    results: 'Risultati:',
    learnings: 'Apprendimenti:',
    alignment: 'Allineamento:',
    valuesIdentified: 'Valori identificati:',
    improvements: 'Miglioramenti suggeriti',
    improvedResponse: 'Risposta migliorata',
    actionPlan: "Piano d'azione",
    deliveryTips: 'Consigli di esposizione',
  },
};

export function MockInterviewPdf({ result, question, company, locale = 'es' }: MockInterviewPdfProps) {
  const tone = PDF_FEATURE_COLORS.interview;
  const copy = MOCK_INTERVIEW_PDF_COPY[locale] ?? MOCK_INTERVIEW_PDF_COPY.es;
  const subtitle = [company, question].filter(Boolean).join(' — ');

  return (
    <Document language={locale}>
      <Page size="A4" style={pdfStyles.page}>
        <PdfHeader featureKey="interview" subtitle={subtitle || undefined} locale={locale} />

        {/* Score overview */}
        <PdfCard style={pdfStyles.overviewCard}>
          <PdfScoreCircle score={result.overallScore} size={64} />
          <View style={pdfStyles.spacerSm} />
          <Text style={[pdfStyles.h2, { textAlign: 'center' }]}>{result.verdict}</Text>
        </PdfCard>

        {/* Subscores */}
        <PdfSectionTitle tone={tone}>{copy.breakdown}</PdfSectionTitle>
        <PdfCard tone={tone}>
          <PdfScoreBar label={copy.content} score={result.contentAnalysis.score} />
          <PdfScoreBar label={copy.structure} score={result.structureAnalysis.score} />
          <PdfScoreBar label={copy.impact} score={result.impactAnalysis.score} />
          <PdfScoreBar label={copy.companyFitShort} score={result.companyFitAnalysis.score} />
        </PdfCard>

        {/* Content analysis */}
        <PdfSectionTitle tone={tone}>{copy.content}</PdfSectionTitle>
        <PdfCard tone={tone} wrap={false}>
          <PdfLabeled label={copy.relevance} style={{ marginBottom: 4 }}>
            <Text style={pdfStyles.body}>{result.contentAnalysis.relevance}</Text>
          </PdfLabeled>
          <PdfLabeled label={copy.depth} style={{ marginBottom: 4 }}>
            <Text style={pdfStyles.body}>{result.contentAnalysis.depth}</Text>
          </PdfLabeled>
          <PdfLabeled label={copy.examples} style={{ marginBottom: 4 }}>
            <Text style={pdfStyles.body}>{result.contentAnalysis.examples}</Text>
          </PdfLabeled>
          <PdfBulletList items={result.contentAnalysis.feedback} bulletColor={tone.fill} />
        </PdfCard>

        {/* Structure analysis */}
        <PdfSectionTitle tone={tone}>{copy.structure}</PdfSectionTitle>
        <PdfCard tone={tone} wrap={false}>
          <PdfLabeled label={copy.starMethod} style={{ marginBottom: 4 }}>
            <Text style={pdfStyles.body}>{result.structureAnalysis.starMethod}</Text>
          </PdfLabeled>
          <PdfLabeled label={copy.clarity} style={{ marginBottom: 4 }}>
            <Text style={pdfStyles.body}>{result.structureAnalysis.clarity}</Text>
          </PdfLabeled>
          <PdfLabeled label={copy.flow} style={{ marginBottom: 4 }}>
            <Text style={pdfStyles.body}>{result.structureAnalysis.flow}</Text>
          </PdfLabeled>
          <PdfBulletList items={result.structureAnalysis.feedback} bulletColor={tone.fill} />
        </PdfCard>

        {/* Impact analysis */}
        <PdfSectionTitle tone={tone}>{copy.impact}</PdfSectionTitle>
        <PdfCard tone={tone} wrap={false}>
          <PdfLabeled label={copy.metrics} style={{ marginBottom: 4 }}>
            <Text style={pdfStyles.body}>{result.impactAnalysis.metrics}</Text>
          </PdfLabeled>
          <PdfLabeled label={copy.results} style={{ marginBottom: 4 }}>
            <Text style={pdfStyles.body}>{result.impactAnalysis.results}</Text>
          </PdfLabeled>
          <PdfLabeled label={copy.learnings} style={{ marginBottom: 4 }}>
            <Text style={pdfStyles.body}>{result.impactAnalysis.learnings}</Text>
          </PdfLabeled>
          <PdfBulletList items={result.impactAnalysis.feedback} bulletColor={tone.fill} />
        </PdfCard>

        {/* Company fit */}
        <PdfSectionTitle tone={tone}>{copy.companyFit}</PdfSectionTitle>
        <PdfCard tone={tone} wrap={false}>
          <PdfLabeled label={copy.alignment} style={{ marginBottom: 4 }}>
            <Text style={pdfStyles.body}>{result.companyFitAnalysis.alignment}</Text>
          </PdfLabeled>
          {result.companyFitAnalysis.values.length > 0 && (
            <PdfLabeled label={copy.valuesIdentified} style={{ marginBottom: 4 }}>
              <PdfBulletList items={result.companyFitAnalysis.values} bulletColor={PDF_SCORE_COLORS.success} />
            </PdfLabeled>
          )}
          <PdfBulletList items={result.companyFitAnalysis.feedback} bulletColor={tone.fill} />
        </PdfCard>

        {/* Improvements */}
        {result.improvements.length > 0 && (
          <>
            <PdfSectionTitle tone={tone}>{copy.improvements}</PdfSectionTitle>
            {result.improvements.map((imp, i) => (
              <PdfCard key={i} tone={tone} wrap={false}>
                <PdfBadge tone={tone} style={{ alignSelf: 'flex-start', marginBottom: 3 }}>
                  {imp.category}
                </PdfBadge>
                <Text style={[pdfStyles.muted, { textDecoration: 'line-through', marginBottom: 2 }]}>
                  {imp.original}
                </Text>
                <Text style={[pdfStyles.body, { color: PDF_SCORE_COLORS.success }]}>{imp.improved}</Text>
                <Text style={[pdfStyles.muted, { marginTop: 2 }]}>{imp.tip}</Text>
              </PdfCard>
            ))}
          </>
        )}

        {/* Improved response */}
        <PdfSectionCard title={copy.improvedResponse} tone={tone}>
          <Text style={pdfStyles.body}>{result.improvedResponse}</Text>
        </PdfSectionCard>

        {/* Action items */}
        {result.actionItems.length > 0 && (
          <PdfSectionCard title={copy.actionPlan} tone={tone}>
            <PdfBulletList items={result.actionItems} bulletColor={tone.fill} />
          </PdfSectionCard>
        )}

        {/* Delivery tips */}
        {result.deliveryTips ? (
          <PdfSectionCard title={copy.deliveryTips} tone={tone}>
            <Text style={pdfStyles.body}>{result.deliveryTips}</Text>
          </PdfSectionCard>
        ) : null}

        <PdfFooter locale={locale} />
      </Page>
    </Document>
  );
}

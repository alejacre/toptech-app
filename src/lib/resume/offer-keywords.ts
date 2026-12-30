import type { ResumeDocumentContent } from '../../../convex/lib/resumeDocumentValidators';
import { escapeRegExp } from '../ai/utils/text';
import { foldText } from '@/lib/utils/fold-text';

/**
 * Offer ↔ CV keyword match. Deterministic and free: the person sees which of
 * the posting's requirements their CV already shows and which it does not, and
 * adds only what is true. No model is involved, so nothing is invented.
 */

/** Usual spelling of common tools and skills, matched accent- and case-insensitively on word boundaries. */
const KNOWN_TERMS = [
  'SQL',
  'Python',
  'Excel',
  'Power BI',
  'Tableau',
  'Looker',
  'JavaScript',
  'TypeScript',
  'React',
  'Node.js',
  'Java',
  'Git',
  'Docker',
  'Kubernetes',
  'AWS',
  'Azure',
  'GCP',
  'Figma',
  'Scrum',
  'Agile',
  'Jira',
  'Salesforce',
  'HubSpot',
  'SAP',
  'SEO',
  'SEM',
  'Google Ads',
  'Meta Ads',
  'LinkedIn Ads',
  'TikTok Ads',
  'Google Analytics',
  'CRM',
  'ERP',
  'B2B',
  'B2C',
  'KPI',
  'OKR',
  'Ecommerce',
  'Shopify',
  'WordPress',
  'Mailchimp',
  'Klaviyo',
  'Email marketing',
  'Copywriting',
  'Canva',
  'Zendesk',
  'Workday',
  'Inglés',
  'English',
  'Francés',
  'French',
  'Alemán',
  'German',
  'Italiano',
  'Italian',
  'Negociación',
  'Liderazgo',
  'Atención al cliente',
  'Contabilidad',
  'Presupuestos',
  'Gestión de proyectos',
  'Análisis de datos',
];

/** Capitalised words that start or structure a posting rather than name a skill. */
const POSTING_WORDS = new Set(
  [
    'buscamos',
    'ofrecemos',
    'requisitos',
    'requerimos',
    'valorable',
    'imprescindible',
    'funciones',
    'responsabilidades',
    'experiencia',
    'empresa',
    'puesto',
    'equipo',
    'especialista',
    'responsable',
    'somos',
    'te',
    'tu',
    'se',
    'si',
    'el',
    'la',
    'los',
    'las',
    'en',
    'para',
    'con',
    'por',
    'we',
    'you',
    'our',
    'the',
    'requirements',
    'responsibilities',
    'about',
    'nice',
    'must',
    'nous',
    'vous',
    'notre',
    'profil',
    'missions',
    'cerchiamo',
    'offriamo',
    'requisiti',
    'marketing',
    'digital',
  ].map((word) => foldText(word)),
);

const MAX_KEYWORDS = 14;

function containsTerm(normalizedText: string, term: string): boolean {
  return new RegExp(`(^|[^a-z0-9])${escapeRegExp(foldText(term))}($|[^a-z0-9])`).test(normalizedText);
}

export function extractOfferKeywords(offer: string): string[] {
  const text = foldText(offer);
  if (!text.trim()) return [];
  const found: string[] = KNOWN_TERMS.filter((term) => containsTerm(text, term));
  const known = new Set(found.flatMap((term) => foldText(term).split(' ')));
  // Tool-like capitalised words the list does not know ("Hotjar"), never at the start of a
  // sentence, a line or a bullet, where any word is capitalised.
  for (const match of offer.matchAll(
    /(?<![.:!?]\s)(?<!^\s*(?:[-•*·–]\s*)?)(?<![\p{L}\p{N}])(\p{Lu}[\p{L}\p{N}+#]{2,})(?![\p{L}\p{N}])/gmu,
  )) {
    const word = match[1];
    const key = foldText(word);
    if (POSTING_WORDS.has(key) || known.has(key) || found.includes(word)) continue;
    found.push(word);
  }
  return found.slice(0, MAX_KEYWORDS);
}

function resumeText(content: ResumeDocumentContent): string {
  return foldText(
    [
      content.header.headline,
      content.summary,
      ...content.experiences.flatMap((exp) => [exp.role, ...exp.bullets]),
      ...content.education.map((edu) => `${edu.degree} ${edu.field ?? ''}`),
      ...content.skills,
      ...content.languages,
      ...content.certifications,
      ...content.customSections.flatMap((section) => section.items),
    ].join(' \n '),
  );
}

export function matchOfferKeywords(
  content: ResumeDocumentContent,
  keywords: string[],
): { present: string[]; missing: string[]; pct: number } {
  const text = resumeText(content);
  const present = keywords.filter((keyword) => containsTerm(text, keyword));
  const missing = keywords.filter((keyword) => !present.includes(keyword));
  return { present, missing, pct: keywords.length > 0 ? Math.round((present.length / keywords.length) * 100) : 0 };
}

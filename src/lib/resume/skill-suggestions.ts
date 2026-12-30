/**
 * Tool and method names to offer as one-tap chips in the guided interview,
 * picked by the target role. Names only (they read the same in every UI
 * language); the person ticks what they actually use, nothing is added for them.
 */
const FAMILIES: Array<{ match: RegExp; skills: string[] }> = [
  {
    match: /market|comunica|social|seo|sem|content|contenid|brand|marca|growth|ads/i,
    skills: [
      'Google Ads',
      'Meta Ads',
      'Google Analytics',
      'SEO',
      'Email marketing',
      'HubSpot',
      'Canva',
      'Copywriting',
      'WordPress',
    ],
  },
  {
    match: /develop|desarroll|program|software|front|back|full.?stack|engineer|ingenier|web|svilupp|développ/i,
    skills: ['JavaScript', 'TypeScript', 'React', 'Node.js', 'Python', 'SQL', 'Git', 'Docker', 'AWS'],
  },
  {
    match: /data|dato|datos|analy|analist|anali|bi\b|business intel|données|dati/i,
    skills: ['SQL', 'Python', 'Excel', 'Power BI', 'Tableau', 'Looker', 'ETL', 'dbt'],
  },
  {
    match: /sales|venta|comercial|account|commercial|vendit|vente|business develop/i,
    skills: ['Salesforce', 'HubSpot', 'CRM', 'B2B', 'LinkedIn Sales Navigator'],
  },
  {
    match: /design|diseñ|ux|ui\b|product design|graphi|gráfic|grafic/i,
    skills: ['Figma', 'Adobe Illustrator', 'Photoshop'],
  },
  {
    match: /product|project|proyect|proget|projet|scrum|agile|pm\b/i,
    skills: ['Jira', 'Scrum', 'Agile', 'Confluence', 'Notion', 'OKR'],
  },
  {
    match: /human|rrhh|hr\b|talent|recruit|selecci|people|ressources humaines|risorse umane/i,
    skills: ['Workday', 'LinkedIn Recruiter', 'SAP SuccessFactors'],
  },
  {
    match: /admin|contab|account|financ|finanz|finance|control|audit/i,
    skills: ['Excel', 'SAP', 'A3', 'Sage', 'Power BI', 'IFRS'],
  },
  {
    match: /customer|cliente|client|support|soporte|atenci|service/i,
    skills: ['Zendesk', 'Salesforce', 'CRM', 'Freshdesk', 'Intercom'],
  },
];

const GENERAL = ['Excel', 'Google Workspace', 'Microsoft 365', 'Notion'];

export function skillSuggestions(targetRole: string | undefined): string[] {
  const role = targetRole?.trim() ?? '';
  const matched = role ? FAMILIES.filter((family) => family.match.test(role)).flatMap((family) => family.skills) : [];
  return [...new Set([...matched, ...GENERAL])].slice(0, 16);
}

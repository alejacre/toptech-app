import { AI_CONFIG } from '../../../constants/api';
import type { CurrencyCode, PayPeriod, SalaryCountryCode } from '../../../salary/config';
import type { Locale } from '../../../../i18n/locales';
import { localized } from '../../../utils/locale';
import { getSalarySystemPrompt } from '../../prompts/salary-prompts';
import { SALARY_TOOL } from '../../prompts/salary-tool';
import { sanitizeForPrompt } from '../../utils/sanitize';
import { buildSalaryJobContext } from '../../utils/job-context';
import { AI_SAMPLING_TEMPERATURE, appendProfileContext, getDateHeader, type AiJobParams } from '../job-params';

export function buildSalaryJobParams(
  input: {
    role: string;
    companyOrSector: string;
    location: string;
    yearsExperience: number;
    level: string;
    workMode: string;
    countryCode: SalaryCountryCode;
    currencyCode: CurrencyCode;
    payPeriod: PayPeriod;
    currentSalary?: number;
    jobDescription?: string;
    locale?: Locale;
  },
  profileContext?: string,
): AiJobParams {
  const locale = input.locale || 'es';
  const userPrompt = buildSalaryAnalysisPrompt(input, locale);
  const systemPrompt = `${getDateHeader(locale)}\n\n${getSalarySystemPrompt(locale)}`;

  return {
    systemPrompt: appendProfileContext(systemPrompt, profileContext),
    userMessage: JSON.stringify([{ type: 'text', text: userPrompt }]),
    toolDefinition: JSON.stringify(SALARY_TOOL),
    toolChoiceType: 'tool',
    toolChoiceName: SALARY_TOOL.name,
    maxTokens: AI_CONFIG.salary.maxTokens,
    temperature: AI_SAMPLING_TEMPERATURE,
    salaryContext: {
      role: input.role,
      companyOrSector: input.companyOrSector,
      location: input.location,
      yearsExperience: String(input.yearsExperience),
      level: input.level,
      workMode: input.workMode,
      countryCode: input.countryCode,
      currencyCode: input.currencyCode,
      payPeriod: input.payPeriod,
      currentSalary: input.currentSalary,
      locale,
    },
  };
}

function buildSalaryAnalysisPrompt(
  input: {
    role: string;
    companyOrSector: string;
    location: string;
    yearsExperience: number;
    level: string;
    workMode: string;
    countryCode: SalaryCountryCode;
    currencyCode: CurrencyCode;
    payPeriod: PayPeriod;
    currentSalary?: number;
    jobDescription?: string;
  },
  locale: Locale,
): string {
  const levelLabels: Record<string, string> = {
    junior: 'Junior/Entry-level',
    mid: 'Mid-level',
    senior: 'Senior',
    staff: 'Staff/Principal',
    manager: 'Engineering Manager',
    director: 'Director/VP',
  };

  const workModeLabels: Record<string, Partial<Record<Locale, string>>> = {
    remote: { es: 'Full remoto', en: 'Remote', fr: 'Télétravail', it: 'Da remoto' },
    hybrid: { es: 'Híbrido', en: 'Hybrid', fr: 'Hybride', it: 'Ibrido' },
    onsite: { es: 'Presencial', en: 'On-site', fr: 'Présentiel', it: 'In sede' },
  };

  // The enum stays in the contract line; prose reads it in the user's language.
  const perPeriodLabels: Record<PayPeriod, Record<Locale, string>> = {
    annual: { en: 'per year', es: 'al año', fr: 'par an', it: "all'anno" },
    monthly: { en: 'per month', es: 'al mes', fr: 'par mois', it: 'al mese' },
    hourly: { en: 'per hour', es: 'por hora', fr: 'de l’heure', it: "all'ora" },
  };
  const perPeriod = perPeriodLabels[input.payPeriod]?.[locale] ?? input.payPeriod;

  // Sanitize all user inputs; one-line fields cannot add fake profile lines.
  const sanitizedRole = sanitizeForPrompt(input.role, { maxLength: 200, preserveNewlines: false });
  const sanitizedSector = sanitizeForPrompt(
    input.companyOrSector ||
      localized(locale, {
        en: 'Not specified',
        fr: 'Non spécifié',
        it: 'Non specificato',
        es: 'No especificado',
      }),
    { maxLength: 200, preserveNewlines: false },
  );
  const sanitizedLocation = sanitizeForPrompt(input.location, { maxLength: 100, preserveNewlines: false });

  const level = levelLabels[input.level] || input.level;
  const workMode = workModeLabels[input.workMode] ? localized(locale, workModeLabels[input.workMode]) : input.workMode;

  // Build optional job description context
  const jdBlock = buildSalaryJobContext(input.jobDescription, locale);
  const currentSalary = input.currentSalary;

  if (locale === 'en') {
    return `Analyze salary for this profile:

- Role: ${sanitizedRole}
- Level: ${level}
- Company/Sector: ${sanitizedSector}
${sanitizedLocation ? `- City/Region: ${sanitizedLocation}\n` : ''}- Salary market (ISO country code): ${input.countryCode}
- Currency for every monetary value: ${input.currencyCode}
- Pay period for every monetary value: ${input.payPeriod}
- Current base salary: ${currentSalary === undefined ? 'Not provided' : `${currentSalary} ${input.currencyCode} ${perPeriod}`}
- Work mode: ${workMode}
- Years of experience: ${input.yearsExperience}${jdBlock}

Treat ${input.countryCode} as the authoritative salary market. When provided, city or region only refines that market.
Estimate that market directly in ${input.currencyCode} ${perPeriod}. Do not convert figures from another market or currency.
Keep base salary and total compensation separate. Express both in the requested pay period.
Provide realistic salary ranges and specific negotiation tips for this profile.`;
  }

  if (locale === 'fr') {
    return `Analyse le salaire pour ce profil :

- Rôle : ${sanitizedRole}
- Niveau : ${level}
- Entreprise/Secteur : ${sanitizedSector}
${sanitizedLocation ? `- Ville/Région : ${sanitizedLocation}\n` : ''}- Marché salarial (code pays ISO) : ${input.countryCode}
- Devise pour tous les montants : ${input.currencyCode}
- Période de paie pour tous les montants : ${input.payPeriod}
- Salaire de base actuel : ${currentSalary === undefined ? 'Non renseigné' : `${currentSalary} ${input.currencyCode} ${perPeriod}`}
- Modalité de travail : ${workMode}
- Années d'expérience : ${input.yearsExperience}${jdBlock}

Considère ${input.countryCode} comme le marché salarial faisant autorité. La ville ou région, si elle est fournie, sert uniquement à affiner ce marché.
Estime directement ce marché en ${input.currencyCode} ${perPeriod}. Ne convertis pas des chiffres depuis un autre marché ou une autre devise.
Sépare clairement le salaire de base de la rémunération totale. Exprime les deux dans la période demandée.
Fournis des fourchettes salariales réalistes et des conseils de négociation spécifiques à ce profil.`;
  }

  if (locale === 'it') {
    return `Analizza lo stipendio per questo profilo:

- Ruolo: ${sanitizedRole}
- Livello: ${level}
- Azienda/Settore: ${sanitizedSector}
${sanitizedLocation ? `- Città/Regione: ${sanitizedLocation}\n` : ''}- Mercato salariale (codice paese ISO): ${input.countryCode}
- Valuta per tutti gli importi: ${input.currencyCode}
- Periodo retributivo per tutti gli importi: ${input.payPeriod}
- Stipendio base attuale: ${currentSalary === undefined ? 'Non indicato' : `${currentSalary} ${input.currencyCode} ${perPeriod}`}
- Modalità di lavoro: ${workMode}
- Anni di esperienza: ${input.yearsExperience}${jdBlock}

Considera ${input.countryCode} il mercato salariale autorevole. La città o regione, se indicata, serve solo a perfezionare quel mercato.
Stima direttamente quel mercato in ${input.currencyCode} ${perPeriod}. Non convertire cifre da un altro mercato o da un'altra valuta.
Mantieni separati stipendio base e retribuzione totale. Esprimi entrambi nel periodo richiesto.
Fornisci fasce salariali realistiche e consigli di negoziazione specifici per questo profilo.`;
  }

  return `Analiza el salario para este perfil:

- Rol: ${sanitizedRole}
- Nivel: ${level}
- Empresa/Sector: ${sanitizedSector}
${sanitizedLocation ? `- Ciudad/Región: ${sanitizedLocation}\n` : ''}- Mercado salarial (código ISO de país): ${input.countryCode}
- Moneda para todos los importes: ${input.currencyCode}
- Periodo de pago para todos los importes: ${input.payPeriod}
- Salario base actual: ${currentSalary === undefined ? 'No proporcionado' : `${currentSalary} ${input.currencyCode} ${perPeriod}`}
- Modalidad: ${workMode}
- Años de experiencia: ${input.yearsExperience}${jdBlock}

Trata ${input.countryCode} como el mercado salarial autoritativo. La ciudad o región, si se proporciona, solo sirve para afinar ese mercado.
Estima ese mercado directamente en ${input.currencyCode} ${perPeriod}. No conviertas cifras desde otro mercado u otra moneda.
Mantén separados el salario base y la compensación total. Expresa ambos en el periodo solicitado.
Proporciona rangos salariales realistas y tips de negociación específicos para este perfil.`;
}

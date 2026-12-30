import { z } from 'zod';
import {
  CURRENCY_CODES,
  DEFAULT_PAY_PERIOD,
  DEFAULT_SALARY_COUNTRY_CODE,
  DEFAULT_SALARY_LOCALE,
  getDefaultCurrencyCode,
  PAY_PERIODS,
  SALARY_COUNTRY_CODES,
  SALARY_LOCALES,
  isSalaryCurrencyAllowed,
} from '@/lib/salary/config';
import { LEVEL_VALUES, WORK_MODE_VALUES } from '@/lib/constants/form-options';

export const salaryAnalysisSchema = z
  .object({
    role: z.string().min(1, 'El rol es obligatorio').max(200, 'Rol muy largo'),
    companyOrSector: z.string().max(200, 'Empresa/sector muy largo').optional().default(''),
    location: z.string().max(100, 'Ubicación muy larga').optional().default(''),
    yearsExperience: z
      .number()
      .min(0, 'Los años de experiencia deben ser 0 o más')
      .max(50, 'Demasiados años de experiencia'),
    level: z.enum(LEVEL_VALUES).optional().default('senior'),
    workMode: z.enum(WORK_MODE_VALUES).optional().default('hybrid'),
    countryCode: z.enum(SALARY_COUNTRY_CODES).default(DEFAULT_SALARY_COUNTRY_CODE),
    currencyCode: z.enum(CURRENCY_CODES).optional(),
    payPeriod: z.enum(PAY_PERIODS).default(DEFAULT_PAY_PERIOD),
    currentSalary: z.number().min(0, 'El salario actual debe ser 0 o más').max(1_000_000_000).optional(),
    jobDescription: z.string().max(10000).optional(),
    /** User's locale for AI response language */
    locale: z.enum(SALARY_LOCALES).default(DEFAULT_SALARY_LOCALE),
    /** Job application the analysis is linked to; ownership is checked server-side. */
    jobApplicationId: z.string().max(64).optional(),
  })
  .superRefine((data, ctx) => {
    const currencyCode = data.currencyCode ?? getDefaultCurrencyCode(data.countryCode);
    if (!isSalaryCurrencyAllowed(data.countryCode, currencyCode)) {
      ctx.addIssue({
        code: 'custom',
        path: ['currencyCode'],
        message: `La moneda ${currencyCode} no está admitida para el mercado ${data.countryCode}`,
      });
    }
  })
  .transform((data) => ({
    ...data,
    currencyCode: data.currencyCode ?? getDefaultCurrencyCode(data.countryCode),
  }));

'use client';

import { useLocale } from 'next-intl';
import type { SalaryInsightsResponse } from '@/lib/types';
import type { CurrencyCode, PayPeriod, SalaryCountryCode } from '@/lib/constants/form-options';
import type { SalaryLocale } from '@/lib/salary/config';
import { formatSalaryRange } from '@/lib/salary/format';

type CompaniesSectionProps = {
  byCompanyType: SalaryInsightsResponse['byCompanyType'];
  countryCode: SalaryCountryCode;
  currencyCode: CurrencyCode;
  payPeriod: PayPeriod;
};

export function CompaniesSection({
  byCompanyType,
  countryCode,
  currencyCode,
  payPeriod,
}: CompaniesSectionProps): React.ReactNode {
  const locale = useLocale() as SalaryLocale;

  return (
    <>
      <ul className="divide-y divide-border">
        {byCompanyType.map((company, i) => (
          <li key={i} className="space-y-1 py-4 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h3 className="min-w-0 break-words font-bold text-foreground">{company.type}</h3>
              <span className="shrink-0 text-foreground">
                {formatSalaryRange(company.baseRange, { countryCode, currencyCode, payPeriod, locale })}
              </span>
            </div>
            <p className="text-sm text-muted-foreground">{company.notes}</p>
          </li>
        ))}
      </ul>
    </>
  );
}

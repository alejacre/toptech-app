'use client';

import { useLocale, useTranslations } from 'next-intl';
import { ResponsiveSection } from '@/components/shared/responsive-section';
import { SectionCardHeader } from '@/components/shared/section-card-header';
import { SalaryDistributionChart } from '@/components/shared/salary-distribution-chart';
import type { SalaryInsightsResponse } from '@/lib/types';
import type { CurrencyCode, PayPeriod, SalaryCountryCode } from '@/lib/constants/form-options';
import type { SalaryLocale } from '@/lib/salary/config';
import { formatSalaryRange } from '@/lib/salary/format';

type RangeSectionProps = {
  result: SalaryInsightsResponse;
  formData: {
    role: string;
    location: string;
    countryCode: SalaryCountryCode;
    currencyCode: CurrencyCode;
    payPeriod: PayPeriod;
    currentSalary?: number;
  };
};

export function RangeSection({ result, formData }: RangeSectionProps): React.ReactNode {
  const t = useTranslations('tools.salary.results');
  const tMarket = useTranslations('formOptions.salaryMarket');
  const locale = useLocale() as SalaryLocale;
  const formatOptions = {
    countryCode: formData.countryCode,
    currencyCode: formData.currencyCode,
    payPeriod: formData.payPeriod,
    locale,
  };
  return (
    <ResponsiveSection>
      <SectionCardHeader
        title={t('roleInLocation', {
          role: formData.role,
          location: formData.location || tMarket(formData.countryCode),
        })}
      />
      <div className="space-y-6">
        <dl className="grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-sm text-muted-foreground">{t('baseSalary')}</dt>
            <dd className="text-2xl font-bold text-foreground sm:text-3xl">
              {formatSalaryRange(result.baseRange, formatOptions)}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">{t('totalComp')}</dt>
            <dd className="text-lg text-foreground sm:text-xl">
              {formatSalaryRange(result.totalCompRange, formatOptions)}
            </dd>
          </div>
        </dl>

        <SalaryDistributionChart
          low={result.baseRange.low}
          median={result.baseRange.median}
          high={result.baseRange.high}
          userSalary={formData.currentSalary}
          countryCode={formData.countryCode}
          currencyCode={formData.currencyCode}
          payPeriod={formData.payPeriod}
          locale={locale}
        />
      </div>
    </ResponsiveSection>
  );
}

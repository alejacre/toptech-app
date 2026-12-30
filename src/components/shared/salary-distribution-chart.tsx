import type { CurrencyCode, PayPeriod, SalaryCountryCode } from '@/lib/constants/form-options';
import type { SalaryLocale } from '@/lib/salary/config';
import { formatSalaryAmount } from '@/lib/salary/format';
import { STATUS_COLORS, type StatusColorKey } from '@/lib/constants/design-tokens';
import { cn } from '@/lib/utils';

interface SalaryDistributionChartProps {
  low: number;
  median: number;
  high: number;
  userSalary?: number;
  countryCode: SalaryCountryCode;
  currencyCode: CurrencyCode;
  payPeriod: PayPeriod;
  locale: SalaryLocale;
}

const CHART_LABELS = {
  en: {
    title: 'Market salary range',
    min: 'Min',
    median: 'Median',
    max: 'Max',
    you: 'You',
    salaryPrefix: 'Your salary of',
    salaryConnector: 'is',
    belowMarket: 'below the market range',
    aboveMarket: 'above the market range',
    atMedian: 'at the market median',
    aboveMedian: 'above the median',
    belowMedian: 'below the median',
  },
  es: {
    title: 'Rango salarial del mercado',
    min: 'Mín',
    median: 'Mediana',
    max: 'Máx',
    you: 'Tú',
    salaryPrefix: 'Tu salario de',
    salaryConnector: 'está',
    belowMarket: 'por debajo del mercado',
    aboveMarket: 'por encima del mercado',
    atMedian: 'en la mediana del mercado',
    aboveMedian: 'por encima de la mediana',
    belowMedian: 'por debajo de la mediana',
  },
  fr: {
    title: 'Fourchette de salaires du marché',
    min: 'Min',
    median: 'Médiane',
    max: 'Max',
    you: 'Toi',
    salaryPrefix: 'Ton salaire de',
    salaryConnector: 'est',
    belowMarket: 'sous la fourchette du marché',
    aboveMarket: 'au-dessus de la fourchette du marché',
    atMedian: 'à la médiane du marché',
    aboveMedian: 'au-dessus de la médiane',
    belowMedian: 'sous la médiane',
  },
  it: {
    title: 'Fascia di stipendi di mercato',
    min: 'Min',
    median: 'Mediana',
    max: 'Max',
    you: 'Tu',
    salaryPrefix: 'Il tuo stipendio di',
    salaryConnector: 'è',
    belowMarket: 'sotto la fascia di mercato',
    aboveMarket: 'sopra la fascia di mercato',
    atMedian: 'nella mediana di mercato',
    aboveMedian: 'sopra la mediana',
    belowMedian: 'sotto la mediana',
  },
} as const;

export function getSalaryChartLabels(locale: string) {
  const language = locale.split('-')[0] as keyof typeof CHART_LABELS;
  return CHART_LABELS[language] ?? CHART_LABELS.en;
}

// Chart dimensions (viewBox coordinates)
const WIDTH = 400;
const HEIGHT = 92;
const PADDING_X = 40;
const AXIS_Y = 42;
const MARK = 10;

/** The market range as a straight line, with a square mark for each figure and for the person's own salary. */
export function SalaryDistributionChart({
  low,
  median,
  high,
  userSalary,
  countryCode,
  currencyCode,
  payPeriod,
  locale,
}: SalaryDistributionChartProps) {
  const labels = getSalaryChartLabels(locale);
  const formatOptions = { countryCode, currencyCode, payPeriod, locale } as const;
  const amount = (value: number) => formatSalaryAmount(value, { ...formatOptions, includePayPeriod: false });

  const values = userSalary === undefined ? [low, high] : [low, high, userSalary];
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const scaleX = (value: number) => PADDING_X + ((value - min) / span) * (WIDTH - PADDING_X * 2);

  const marks = [
    { label: labels.min, value: low, main: false },
    { label: labels.median, value: median, main: true },
    { label: labels.max, value: high, main: false },
  ];

  // User position message: below the range is a problem, above the median is
  // good news, around the median or just below it deserves attention.
  const getUserPosition = (): { text: string; tone: StatusColorKey } | null => {
    if (userSalary === undefined) return null;

    const diff = userSalary - median;
    const percentDiff = Math.abs(Math.round((diff / median) * 100));

    if (userSalary < low) return { text: labels.belowMarket, tone: 'danger' };
    if (userSalary > high) return { text: labels.aboveMarket, tone: 'success' };
    if (percentDiff <= 5) return { text: labels.atMedian, tone: 'warning' };
    if (diff > 0) return { text: labels.aboveMedian, tone: 'success' };
    return { text: labels.belowMedian, tone: 'warning' };
  };

  const position = getUserPosition();

  return (
    <div className="mt-6 space-y-2">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        role="img"
        aria-label={`${labels.title}: ${[
          ...marks.map(({ label, value }) => `${label} ${amount(value)}`),
          ...(userSalary === undefined ? [] : [`${labels.you} ${amount(userSalary)}`]),
        ].join(', ')}`}
        className="h-auto w-full max-w-xl mx-auto"
      >
        <line
          x1={PADDING_X}
          y1={AXIS_Y}
          x2={WIDTH - PADDING_X}
          y2={AXIS_Y}
          stroke="hsl(var(--border))"
          strokeWidth="2"
        />
        <line x1={scaleX(low)} y1={AXIS_Y} x2={scaleX(high)} y2={AXIS_Y} stroke="hsl(var(--accent))" strokeWidth="4" />
        {marks.map(({ label, value, main }) => (
          <g key={label}>
            <rect
              x={scaleX(value) - MARK / 2}
              y={AXIS_Y - MARK / 2}
              width={MARK}
              height={MARK}
              fill={main ? 'hsl(var(--accent))' : 'hsl(var(--background))'}
              stroke="hsl(var(--accent))"
              strokeWidth="2"
            />
            <text
              x={scaleX(value)}
              y={AXIS_Y + 22}
              textAnchor="middle"
              className={cn('text-2xs', main ? 'fill-foreground font-bold' : 'fill-muted-foreground')}
            >
              {amount(value)}
            </text>
            <text x={scaleX(value)} y={AXIS_Y + 36} textAnchor="middle" className="fill-muted-foreground text-2xs">
              {label}
            </text>
          </g>
        ))}
        {userSalary !== undefined && (
          <g>
            <rect
              x={scaleX(userSalary) - MARK / 2}
              y={AXIS_Y - MARK / 2}
              width={MARK}
              height={MARK}
              fill="hsl(var(--warning))"
            />
            <text
              x={scaleX(userSalary)}
              y={AXIS_Y - 14}
              textAnchor="middle"
              className="fill-foreground text-2xs font-bold"
            >
              {labels.you}: {amount(userSalary)}
            </text>
          </g>
        )}
      </svg>

      {position && userSalary !== undefined && (
        <p className={cn('text-center text-sm', STATUS_COLORS[position.tone].text)}>
          {labels.salaryPrefix} {formatSalaryAmount(userSalary, formatOptions)} {labels.salaryConnector} {position.text}
        </p>
      )}
    </div>
  );
}

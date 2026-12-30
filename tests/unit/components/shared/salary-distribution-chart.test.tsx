import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  getSalaryChartLabels,
  SalaryDistributionChart,
} from '../../../../src/components/shared/salary-distribution-chart';

describe('getSalaryChartLabels', () => {
  it.each([
    ['en-US', 'Market salary range', 'You'],
    ['es-ES', 'Rango salarial del mercado', 'Tú'],
    ['fr-FR', 'Fourchette de salaires du marché', 'Toi'],
    ['it-IT', 'Fascia di stipendi di mercato', 'Tu'],
  ])('localizes chart copy for %s', (locale, title, you) => {
    const labels = getSalaryChartLabels(locale);

    expect(labels.title).toBe(title);
    expect(labels.you).toBe(you);
  });

  it('falls back to English for unsupported locales', () => {
    expect(getSalaryChartLabels('de-DE')).toBe(getSalaryChartLabels('en-US'));
  });

  it('renders a zero current base salary with the selected market units', () => {
    render(
      <SalaryDistributionChart
        low={1_000}
        median={1_500}
        high={2_000}
        userSalary={0}
        countryCode="ES"
        currencyCode="EUR"
        payPeriod="monthly"
        locale="es"
      />,
    );

    expect(screen.getByText(/Tu salario de/)).toHaveTextContent(/0\s*€\/mes/);
    expect(screen.getByText(/Tu salario de/)).toHaveTextContent('por debajo del mercado');
  });
  it('marks each figure and the own salary with a square on a straight range', () => {
    const { container } = render(
      <SalaryDistributionChart
        low={40_000}
        median={48_000}
        high={56_000}
        userSalary={44_000}
        countryCode="ES"
        currencyCode="EUR"
        payPeriod="annual"
        locale="es"
      />,
    );

    const chart = screen.getByRole('img', { name: /^Rango salarial del mercado: / });
    // The image hides its text from screen readers, so its name carries every figure.
    expect(chart).toHaveAccessibleName(/Mediana \d/);
    expect(chart).toHaveAccessibleName(/Tú \d/);
    expect(container.querySelectorAll('rect')).toHaveLength(4);
    expect(container.querySelector('path, circle')).toBeNull();
    expect(screen.getByText(/Tu salario de/)).toHaveTextContent('por debajo de la mediana');
  });
});

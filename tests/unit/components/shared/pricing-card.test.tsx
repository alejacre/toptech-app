import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithIntl } from '../landing/intl-harness';
import { PLAN_LIMITS_DISPLAY } from '@/lib/constants/billing';

vi.mock('next-intl', async (importOriginal) => importOriginal());

import { PricingCardContent, type PlanId } from '@/components/shared/pricing-card';

/** The limit printed at the end of a tool's row in the plan card. */
function limitFor(toolLabel: string): string | null | undefined {
  const row = screen.getByText(toolLabel).closest('li');
  return row?.lastElementChild?.textContent;
}

/** Each tool row of the plan card in order: its name, and whether both its icon and limit say locked. */
function toolRows(): Array<[tool: string | null | undefined, locked: boolean]> {
  const rows = screen.getByText('CV Roast').closest('ul')?.children ?? [];
  return Array.from(rows, (row) => {
    const lockIcon = row.querySelector('svg.lucide-lock') !== null;
    const lockLabel = row.lastElementChild?.textContent === 'No disponible';
    expect(lockLabel, `${row.textContent}: lock label matches the icon`).toBe(lockIcon);
    return [row.firstElementChild?.textContent, lockIcon];
  });
}

describe('PricingCardContent limits', () => {
  it('lists Mock Interview in minutes and the other tools in uses', () => {
    expect(PLAN_LIMITS_DISPLAY.pro.mockInterview).toBe(120);
    renderWithIntl(
      <PricingCardContent planId="pro">
        <span />
      </PricingCardContent>,
    );

    expect(limitFor('Mock Interview')).toBe(`${PLAN_LIMITS_DISPLAY.pro.mockInterview} min`);
    expect(limitFor('CV Roast')).toBe(`${PLAN_LIMITS_DISPLAY.pro.cvRoast} usos`);
  });

  it('says what each partial Free trial includes', () => {
    renderWithIntl(
      <PricingCardContent planId="free">
        <span />
      </PricingCardContent>,
    );

    expect(limitFor('Mock Interview')).toBe(`${PLAN_LIMITS_DISPLAY.free.mockInterview} min en total`);
    expect(limitFor('CV Roast')).toBe('1 uso con 3 reescrituras');
    expect(limitFor('Brand Boost')).toBe('1 uso con nota y 3 prioridades');
    expect(limitFor('Salary Radar')).toBe('1 uso');
  });

  it.each<{ planId: PlanId; locked: string[] }>([
    { planId: 'free', locked: ['Cover Letter'] },
    { planId: 'pro', locked: [] },
  ])('lists every tool in order on the $planId card and locks $locked', ({ planId, locked }) => {
    renderWithIntl(
      <PricingCardContent planId={planId}>
        <span />
      </PricingCardContent>,
    );

    const tools = [
      'CV Roast',
      'Salary Radar',
      'Brand Boost',
      'Mock Interview',
      'Cover Letter',
      'Mi CV (asistencias de IA)',
    ];
    expect(toolRows()).toEqual(tools.map((tool) => [tool, locked.includes(tool)]));
  });
});

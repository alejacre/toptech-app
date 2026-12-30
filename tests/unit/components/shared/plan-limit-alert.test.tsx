import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithIntl, type TestLocale } from '../landing/intl-harness';

// Real copy in every locale, so the shipped strings are what is asserted.
vi.mock('next-intl', async (importOriginal) => importOriginal());

import { PlanLimitAlert } from '@/components/shared/plan-limit-alert';

describe('PlanLimitAlert', () => {
  it.each<[TestLocale, string, string]>([
    ['es', 'Has llegado al límite de tu plan', 'Ver planes'],
    ['en', "You've reached your plan's limit", 'See plans'],
    ['fr', 'Tu as atteint la limite de ton offre', 'Voir les offres'],
    ['it', 'Hai raggiunto il limite del tuo piano', 'Vedi i piani'],
  ])('announces the plan limit in %s and links to /pricing', (locale, title, cta) => {
    renderWithIntl(<PlanLimitAlert />, locale);
    expect(screen.getByRole('alert')).toHaveTextContent(title);
    expect(screen.getByRole('link', { name: cta })).toHaveAttribute('href', '/pricing');
  });
});

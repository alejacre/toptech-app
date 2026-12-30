import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithIntl, type TestLocale } from '../landing/intl-harness';

vi.mock('next-intl', async (importOriginal) => importOriginal());

import { PricingFaqSection } from '@/components/shared/pricing-faq-section';

describe('PricingFaqSection', () => {
  it.each<[TestLocale, string, string]>([
    ['es', 'Soy Junior o estoy empezando en tech. ¿Qué plan me conviene?', '3 min de entrevista por voz'],
    ['en', "I'm Junior or just starting out in tech. Which plan?", '3 min of voice interview'],
    ['fr', 'Je suis Junior ou je débute dans la tech. Quel plan?', '3 min d’entretien vocal'],
    ['it', 'Sono Junior o sto iniziando nella tech. Quale piano?', '3 min di colloquio vocale'],
  ])('quotes the Free voice minutes from the plan table (%s)', (locale, question, minutes) => {
    renderWithIntl(<PricingFaqSection />, locale);
    for (const button of screen.getAllByRole('button')) fireEvent.click(button);
    expect(screen.getByRole('button', { name: question })).toBeInTheDocument();
    expect(screen.getByText(new RegExp(minutes))).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/[{}]/);
  });
});

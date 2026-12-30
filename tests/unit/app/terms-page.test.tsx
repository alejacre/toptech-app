import React from 'react';
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithIntl } from '../components/landing/intl-harness';

vi.mock('next-intl', async (orig) => orig());
vi.mock('@/components/general/page-layout', () => ({
  default: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

import TermsPage from '@/app/[locale]/(public)/terms/page';

describe('terms provider block (LSSI-CE)', () => {
  it.each([
    ['es', 'Titular', 'NIF', 'Domicilio'],
    ['en', 'Owner', 'Tax ID (NIF)', 'Address'],
    ['fr', 'Titulaire', 'NIF', 'Adresse'],
    ['it', 'Titolare', 'NIF', 'Indirizzo'],
  ] as const)('%s names the holder, NIF and full address', (locale, holder, taxId, address) => {
    renderWithIntl(<TermsPage />, locale);

    for (const [label, value] of [
      [holder, 'Laura Pérez'],
      [taxId, '00000000T'],
      [address, 'Calle Ejemplo 1, 28001 Madrid'],
    ]) {
      expect(screen.getByText(label).nextElementSibling?.textContent).toBe(value);
    }
    expect(screen.queryByText(/^(España|Spain|Espagne|Spagna)$/)).toBeNull();
  });
});

describe('terms withdrawal section (TRLGDCU arts. 97, 102-108, Anexo I)', () => {
  it.each([
    ['es', '7. Derecho de desistimiento', /14 días naturales/],
    ['en', '7. Right of withdrawal', /14 calendar days/],
    ['fr', '7. Droit de rétractation', /14 jours calendaires/],
    ['it', '7. Diritto di recesso', /14 giorni di calendario/],
  ] as const)('%s states the 14-day right and fills the model form with the provider', (locale, title, period) => {
    renderWithIntl(<TermsPage />, locale);

    const section = screen.getByRole('heading', { name: title }).parentElement!;
    expect(section).toHaveTextContent(period);
    expect(section).toHaveTextContent('admin@toptech.es');
    expect(section).toHaveTextContent(/Laura Pérez, .*NIF\)? 00000000T, Calle Ejemplo 1, 28001 Madrid/);
    expect(section.textContent).not.toMatch(/\{(email|name|address|taxId)\}/);
  });
});

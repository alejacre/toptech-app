import React from 'react';
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithIntl, type TestLocale } from '../components/landing/intl-harness';
import es from '../../../messages/es.json';
import en from '../../../messages/en.json';
import fr from '../../../messages/fr.json';
import it_ from '../../../messages/it.json';
import { DATA_CONTROLLER_FIELDS, getDataControllerParams } from '@/lib/constants/legal';
import { RETENTION } from '../../../convex/retention';

vi.mock('next-intl', async (orig) => orig());
vi.mock('@/components/general/page-layout', () => ({
  default: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

import { PrivacyPolicyView } from '@/app/[locale]/(public)/privacy/_components/privacy-policy-view';

const FILLED = {
  controllerName: 'Ejemplo SL',
  controllerTaxId: 'B00000000',
  controllerAddress: 'Calle Falsa 1, 28000 Madrid',
  contactEmail: 'privacy@example.com',
};

describe('getDataControllerParams', () => {
  it('marks every unset field as pending outside production', () => {
    expect(getDataControllerParams(false, { ...FILLED, controllerTaxId: '  ' })).toEqual({
      ...FILLED,
      controllerTaxId: '[PENDING controllerTaxId]',
      hasTaxId: 'yes',
      hasAddress: 'yes',
    });
  });

  it('never shows the pending marker in production', () => {
    const params = getDataControllerParams(true, { ...FILLED, contactEmail: '' });
    expect(params.contactEmail).toBe('');
    expect(Object.values(params).join(' ')).not.toContain('PENDING');
  });

  it('flags a missing tax ID or address in production so its clause is dropped', () => {
    expect(getDataControllerParams(true, { ...FILLED, controllerTaxId: '', controllerAddress: ' ' })).toMatchObject({
      hasTaxId: 'no',
      hasAddress: 'no',
    });
    expect(getDataControllerParams(true, FILLED)).toMatchObject({ hasTaxId: 'yes', hasAddress: 'yes' });
  });
});

describe('privacy policy copy', () => {
  const locales = { es, en, fr, it: it_ };

  it.each(Object.keys(locales) as TestLocale[])('%s only uses the controller params', (locale) => {
    const text = JSON.stringify(locales[locale].pages.privacy);
    const used = new Set([...text.matchAll(/\{(\w+)[,}]/g)].map((match) => match[1]));
    expect([...used].sort()).toEqual([...DATA_CONTROLLER_FIELDS, 'hasAddress', 'hasTaxId'].sort());
  });

  it.each([
    ['es', '24 meses', '12 meses', '30 días', '90 días'],
    ['en', '24 months', '12 months', '30 days', '90 days'],
    ['fr', '24 mois', '12 mois', '30 jours', '90 jours'],
    ['it', '24 mesi', '12 mesi', '30 giorni', '90 giorni'],
  ] as const)('%s states the retention periods the sweeps enforce', (locale, leads, aiJobs, rawPayload, errorLogs) => {
    expect(RETENTION).toMatchObject({
      feedbackDays: 730,
      resourceDownloadDays: 730,
      enterpriseLeadDays: 730,
      aiJobDays: 365,
      billingRawPayloadDays: 30,
    });
    const retention = locales[locale].pages.privacy.sections.find((section) => section.id === 'retention')!.items;
    const leadsItem = retention.find((item) => item.includes(leads))!;
    expect(leadsItem).toBeDefined();
    expect(leadsItem).not.toMatch(/hasta que nos pidas|until you ask|jusqu'à ce que|finché non/);
    expect(retention.some((item) => item.includes(aiJobs))).toBe(true);
    expect(retention.some((item) => item.includes(rawPayload) && /Stripe/.test(item))).toBe(true);
    expect(retention.some((item) => item.includes(errorLogs))).toBe(true);
  });

  it.each(Object.keys(locales) as TestLocale[])('%s covers the career diagnostic like the Spanish master', (locale) => {
    const section = (l: TestLocale) =>
      locales[l].pages.privacy.sections.find((s: { id: string }) => s.id === 'careerDiagnostic');
    expect(section(locale)?.items).toHaveLength(section('es')?.items.length ?? -1);
    expect(JSON.stringify(section(locale))).toMatch(/24/);
  });

  it.each(Object.keys(locales) as TestLocale[])('%s names Laura as the only controller', (locale) => {
    expect(JSON.stringify(locales[locale].pages.privacy)).not.toMatch(/alejandro/i);
  });

  it('names OpenAI, not Anthropic, and every current processor', () => {
    const text = JSON.stringify(es.pages.privacy);
    expect(text).not.toMatch(/anthropic/i);
    for (const name of [
      'Convex',
      'Vercel',
      'OpenAI',
      'Stripe',
      'Resend',
      'Microsoft Clarity',
      'PostHog',
      'Hostinger',
      'Google',
      'YouTube',
    ]) {
      expect(text).toContain(name);
    }
  });
});

describe('PrivacyPolicyView', () => {
  it('shows a visible pending marker for unset controller details outside production', () => {
    renderWithIntl(
      <PrivacyPolicyView
        controller={getDataControllerParams(false, { ...FILLED, controllerName: '', contactEmail: '' })}
      />,
    );

    expect(screen.getByText(/Responsable: \[PENDING controllerName\], con NIF\/CIF B00000000/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /PENDING/ })).not.toBeInTheDocument();
    expect(screen.getAllByText(/\[PENDING contactEmail\]/).length).toBeGreaterThan(1);
  });

  it('renders the filled controller identity and a mail link in every locale', () => {
    for (const locale of ['es', 'en', 'fr', 'it'] as const) {
      const { unmount } = renderWithIntl(
        <PrivacyPolicyView controller={getDataControllerParams(true, FILLED)} />,
        locale,
      );

      expect(screen.getAllByText(/Ejemplo SL/).length).toBeGreaterThan(0);
      expect(screen.getByRole('link', { name: 'privacy@example.com' })).toHaveAttribute(
        'href',
        'mailto:privacy@example.com',
      );
      expect(document.body.textContent).not.toMatch(/PENDING|\{controller|\{contactEmail/);
      unmount();
    }
  });
});

describe('PrivacyPolicyView controller clause', () => {
  const EXPECTED_SENTENCE = {
    es: 'Responsable: Laura Pérez, con NIF/CIF 00000000T y domicilio en Calle Ejemplo 1, 28001 Madrid.',
    en: 'Controller: Laura Pérez, tax ID (NIF/CIF) 00000000T, address Calle Ejemplo 1, 28001 Madrid.',
    fr: 'Responsable : Laura Pérez, NIF/CIF 00000000T, demeurant Calle Ejemplo 1, 28001 Madrid.',
    it: 'Titolare: Laura Pérez, NIF/CIF 00000000T, con domicilio in Calle Ejemplo 1, 28001 Madrid.',
  } as const;

  it.each(Object.keys(EXPECTED_SENTENCE) as Array<keyof typeof EXPECTED_SENTENCE>)(
    '%s shows the live controller name, tax ID and address in production',
    (locale) => {
      renderWithIntl(<PrivacyPolicyView controller={getDataControllerParams(true)} />, locale);

      expect(screen.getByText(EXPECTED_SENTENCE[locale])).toBeInTheDocument();
      const text = document.body.textContent ?? '';
      expect(text).toContain('Laura Pérez, Calle Ejemplo 1, 28001 Madrid. ');
      expect(text).not.toMatch(/ en \.| à \.| in \.|, \.|\[PENDING|\{has/);
      expect(screen.getByRole('link', { name: 'admin@toptech.es' })).toHaveAttribute('href', 'mailto:admin@toptech.es');
    },
  );

  it.each([
    ['es', 'Responsable: Ejemplo SL, con NIF/CIF B00000000.'],
    ['en', 'Controller: Ejemplo SL, tax ID (NIF/CIF) B00000000.'],
    ['fr', 'Responsable : Ejemplo SL, NIF/CIF B00000000.'],
    ['it', 'Titolare: Ejemplo SL, NIF/CIF B00000000.'],
  ] as const)('%s omits the address clause when only the address is unset in production', (locale, sentence) => {
    renderWithIntl(
      <PrivacyPolicyView controller={getDataControllerParams(true, { ...FILLED, controllerAddress: '' })} />,
      locale,
    );

    expect(screen.getByText(sentence)).toBeInTheDocument();
    const text = document.body.textContent ?? '';
    expect(text).not.toMatch(/domicilio en|, address |demeurant|con domicilio in/);
    expect(text).not.toMatch(/ en \.| à \.| in \.|, \.|\[PENDING|\{has/);
  });

  it('keeps the address when only the tax ID is unset', () => {
    renderWithIntl(
      <PrivacyPolicyView controller={getDataControllerParams(true, { ...FILLED, controllerTaxId: '' })} />,
    );

    expect(
      screen.getByText('Responsable: Ejemplo SL, con domicilio en Calle Falsa 1, 28000 Madrid.'),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/NIF\/CIF/);
  });

  it.each([
    ['es', 'Responsable: Ejemplo SL, con NIF/CIF B00000000 y domicilio en Calle Falsa 1, 28000 Madrid.'],
    ['en', 'Controller: Ejemplo SL, tax ID (NIF/CIF) B00000000, address Calle Falsa 1, 28000 Madrid.'],
    ['fr', 'Responsable : Ejemplo SL, NIF/CIF B00000000, demeurant Calle Falsa 1, 28000 Madrid.'],
    ['it', 'Titolare: Ejemplo SL, NIF/CIF B00000000, con domicilio in Calle Falsa 1, 28000 Madrid.'],
  ] as const)('%s renders the full controller sentence and footer when every field is set', (locale, sentence) => {
    renderWithIntl(<PrivacyPolicyView controller={getDataControllerParams(true, FILLED)} />, locale);

    expect(screen.getByText(sentence)).toBeInTheDocument();
    expect(document.body.textContent).toContain('Ejemplo SL, Calle Falsa 1, 28000 Madrid. ');
  });
});

describe('cookie policy copy', () => {
  const locales = { es, en, fr, it: it_ };

  it.each(Object.keys(locales) as TestLocale[])('%s lists the same five groups and entries', (locale) => {
    const counts = locales[locale].pages.cookies.types.map((type) => type.cookies.length);
    expect(counts).toEqual(es.pages.cookies.types.map((type) => type.cookies.length));
    expect(counts).toHaveLength(5);
  });

  it('names what really stores data and keeps Vercel in the cookieless group', () => {
    const [technical, preferences, analytics, cookieless, thirdParty] = es.pages.cookies.types.map((type) =>
      type.cookies.map((cookie) => cookie.name).join(' '),
    );
    expect(technical).toContain('__convexAuthJWT');
    expect(technical).toContain('toptech-cookie-consent');
    expect(preferences).toContain('g_state');
    expect(analytics).toMatch(/_clck.*ph_\*_posthog.*toptech-acquisition/);
    expect(cookieless).toMatch(/Vercel Web Analytics.*Vercel Speed Insights/);
    expect(thirdParty).toMatch(/Stripe.*YouTube/);
    expect(`${technical} ${preferences} ${analytics} ${thirdParty}`).not.toContain('Vercel');
    expect(JSON.stringify(es.pages.cookies)).not.toMatch(/completamente anónim|anónimos/);
  });
});

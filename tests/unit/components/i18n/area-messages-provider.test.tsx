import { render, screen } from '@testing-library/react';
import { NextIntlClientProvider, useTranslations } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';
// The real library: tests/setup.ts replaces next-intl with a key-echo mock.
vi.mock('next-intl', async (importOriginal) => importOriginal());

import { AreaMessagesProvider } from '@/components/i18n/area-messages-provider';

function Both() {
  const tCommon = useTranslations('common');
  const tAdmin = useTranslations('admin');
  return (
    <p>
      {tCommon('save')} / {tAdmin('title')}
    </p>
  );
}

describe('AreaMessagesProvider', () => {
  it("adds the area's namespaces on top of the root's", () => {
    render(
      <NextIntlClientProvider locale="es" timeZone="Europe/Madrid" messages={{ common: { save: 'Guardar' } }}>
        <AreaMessagesProvider messages={{ admin: { title: 'Panel' } }}>
          <Both />
        </AreaMessagesProvider>
      </NextIntlClientProvider>,
    );
    expect(screen.getByText('Guardar / Panel')).toBeInTheDocument();
  });
});

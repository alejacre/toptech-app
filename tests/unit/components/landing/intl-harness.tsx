import React from 'react';
import { render } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import es from '../../../../messages/es.json';
import en from '../../../../messages/en.json';
import fr from '../../../../messages/fr.json';
import it from '../../../../messages/it.json';

const MESSAGES = { es, en, fr, it } as const;
export type TestLocale = keyof typeof MESSAGES;

/**
 * Renders with the real locale files so landing tests assert the copy that
 * ships. Test files must opt out of the global next-intl mock with
 * `vi.mock('next-intl', async (orig) => orig())`.
 */
export function renderWithIntl(ui: React.ReactElement, locale: TestLocale = 'es') {
  return render(
    <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]} timeZone="Europe/Madrid">
      {ui}
    </NextIntlClientProvider>,
  );
}

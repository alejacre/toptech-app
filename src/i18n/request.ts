import { getRequestConfig } from 'next-intl/server';
import { routing } from './routing';

export default getRequestConfig(async ({ requestLocale }) => {
  let locale = await requestLocale;
  if (!locale || !routing.locales.includes(locale as (typeof routing.locales)[number])) {
    locale = routing.defaultLocale;
  }
  return {
    locale,
    // Without this, next-intl hands the server's runtime zone (UTC on Vercel)
    // to the client, so interview times typed in Spain show 1-2 hours early.
    // The audience is es/fr/it (CET) and the emails use Madrid time too.
    timeZone: 'Europe/Madrid',
    messages: (await import(`../../messages/${locale}.json`)).default,
  };
});

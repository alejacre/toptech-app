// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('next-intl/server', () => ({ getRequestConfig: <T>(factory: T) => factory }));

import requestConfig from '@/i18n/request';

type Factory = (params: {
  requestLocale: Promise<string | undefined>;
}) => Promise<{ locale: string; timeZone?: string }>;

describe('next-intl request config', () => {
  it('pins the time zone so client dates do not inherit the server runtime zone (UTC)', async () => {
    const config = await (requestConfig as unknown as Factory)({ requestLocale: Promise.resolve('fr') });
    expect(config).toMatchObject({ locale: 'fr', timeZone: 'Europe/Madrid' });
  });
});

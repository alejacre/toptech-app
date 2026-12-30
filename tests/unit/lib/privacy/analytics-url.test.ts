// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { withoutSensitiveParams } from '@/lib/privacy/analytics-url';

describe('withoutSensitiveParams', () => {
  it.each([
    {
      name: 'a Salary Radar role',
      url: 'https://www.toptech.es/es/salary?role=Senior%20Data%20Engineer&utm_source=map',
      cleaned: 'https://www.toptech.es/es/salary?utm_source=map',
    },
    {
      name: 'an unsubscribe token',
      url: 'https://www.toptech.es/es/unsubscribe?token=abc123',
      cleaned: 'https://www.toptech.es/es/unsubscribe',
    },
    {
      name: 'an OAuth code and state, in any case',
      url: '/es/auth/callback?CODE=xyz&State=s1#top',
      cleaned: '/es/auth/callback#top',
    },
    {
      name: 'a Stripe checkout session id',
      url: '/es/billing?checkout=success&session_id=cs_test_1',
      cleaned: '/es/billing?checkout=success',
    },
    {
      name: 'a role inside an encoded redirect target',
      url: '/es/auth/login?redirect=%2Fes%2Fsalary%3Frole%3DCTO%26days%3D7',
      cleaned: '/es/auth/login?redirect=%2Fes%2Fsalary%3Fdays%3D7',
    },
    {
      name: 'an email parameter',
      url: '/es/auth/signup?email=ana%40example.com&token=t',
      cleaned: '/es/auth/signup',
    },
  ])('drops $name', ({ url, cleaned }) => {
    expect(withoutSensitiveParams(url)).toBe(cleaned);
  });

  it.each([
    'https://www.toptech.es/es/applications?job=j1&view=board',
    '/es/resume-builder?jobId=j1',
    'https://www.toptech.es/es',
    'not a url',
  ])('leaves %s unchanged', (url) => {
    expect(withoutSensitiveParams(url)).toBe(url);
  });
});
